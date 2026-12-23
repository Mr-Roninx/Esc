import * as fs from 'fs'
import * as path from 'path'
import { spawn } from 'child_process'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { build } from 'esbuild'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { DB, GraphTransactionService, JsonlStore, KEPT_REVISIONS, Ledger, currentBranch } from '@esc/dictionary'
import { cmdDecide } from '../../packages/cli/src/commands/decide'
import { cmdHandoff } from '../../packages/cli/src/commands/handoff'
import { cmdRebuild } from '../../packages/cli/src/commands/rebuild'
import { cmdSync } from '../../packages/cli/src/commands/sync'
import { cmdTaskDone, cmdTaskNote, cmdTaskStart } from '../../packages/cli/src/commands/task'
import { cmdUpdate } from '../../packages/cli/src/commands/update'
import { listOpenTasks, type TaskFileRecord } from '../../packages/cli/src/memory'
import { createMcpServer } from '../../packages/cli/src/mcp'
import { cleanup, dbPath, makeTempProject } from '../helpers'

let root: string
let said: string[]

beforeEach(() => {
  root = makeTempProject()
  fs.mkdirSync(path.join(root, 'src'))
  fs.writeFileSync(path.join(root, 'src', 'a.ts'), 'export const a = 1\n')
  said = []
  vi.stubEnv('ESC_AGENT_ID', '')
  vi.stubEnv('ESC_AGENT_MODEL', '')
  vi.spyOn(process, 'cwd').mockReturnValue(root)
  vi.spyOn(console, 'log').mockImplementation((...line) => void said.push(line.join(' ')))
  vi.spyOn(console, 'error').mockImplementation((...line) => void said.push(line.join(' ')))
  vi.spyOn(process, 'exit').mockImplementation((code) => {
    throw new Error(`exit ${code}`)
  })
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  cleanup(root)
})

const taskOf = (agent?: string): TaskFileRecord =>
  listOpenTasks(root).find(({ task }) => task.agent?.id === (agent ?? 'unknown'))!.task
const handoff = (agent?: string) => {
  said = []
  cmdHandoff({ agent })
  return said.join('\n')
}
const section = (text: string, title: string) => text.split(`## ${title}\n`)[1].split('\n\n')[0]

async function connect() {
  const server = createMcpServer({ projectRoot: root })
  const client = new Client({ name: 'test-editor', version: '1.0.0' })
  const [a, b] = InMemoryTransport.createLinkedPair()
  await Promise.all([server.connect(a), client.connect(b)])
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const result = (await client.callTool({ name, arguments: args })) as any
    return { isError: result.isError === true, text: result.content[0].text, data: JSON.parse(result.content[0].text) }
  }
  return { call, close: () => client.close() }
}

describe('handoff', () => {
  it('carries notes, decision text and each kind of checkpoint', () => {
    cmdTaskStart('Add checkout', {})
    cmdTaskNote('Uses the test card')
    cmdTaskNote('Write the form', { as: 'next' })
    cmdTaskNote('Send receipts', { as: 'next' })
    cmdTaskNote('write the form', { as: 'done' })
    cmdTaskNote('Which currency?', { as: 'question' })
    cmdDecide('Charge on the server', {})

    const text = handoff()
    expect(section(text, 'Done')).toBe('- write the form')
    expect(section(text, 'Next')).toBe('- Send receipts')
    expect(section(text, 'Notes')).toBe('- Uses the test card')
    expect(section(text, 'Open Questions')).toBe('- Which currency?')
    expect(section(text, 'Decisions')).toMatch(/^- Charge on the server \[decision:/)

    cmdTaskNote('Which currency?', { as: 'answered' })
    expect(taskOf().openQuestions).toEqual([])
    expect(() => cmdTaskNote('Never asked', { as: 'answered' })).toThrow('No open question matches')
    expect(() => cmdTaskNote('x', { as: 'maybe' })).toThrow('exit 1')
  })

  it('shows every open task when nobody says which', () => {
    cmdTaskStart('Backend work', { agent: 'one' })
    cmdTaskStart('Frontend work', { agent: 'two' })
    expect(handoff()).toMatch(/Backend work[\s\S]*Frontend work|Frontend work[\s\S]*Backend work/)
    expect(handoff('two')).not.toContain('Backend work')
  })
})

describe('whose task it is', () => {
  it('never adds work to another agent’s task', async () => {
    cmdTaskStart('Backend work', { agent: 'one' })
    cmdDecide('Mine', { agent: 'two' })
    expect(() => cmdTaskNote('Mine too', { agent: 'two' })).toThrow('exit 1')
    await cmdUpdate({ paths: ['src/a.ts'], 'no-llm': true, agent: 'two' })
    expect(taskOf('one')).toMatchObject({ decisions: [], touchedFiles: [] })
    expect(taskOf('one').notes).toBeUndefined()
  })

  it('asks which agent when several tasks are open and none is named', () => {
    cmdTaskStart('Backend work', { agent: 'one' })
    cmdTaskStart('Frontend work', { agent: 'two' })
    expect(() => cmdTaskNote('Whose?')).toThrow('exit 1')
    expect(said.join('\n')).toContain('Several tasks are open')
  })

  it('checks the task being closed, not another one', async () => {
    await cmdSync({ 'no-llm': true })
    cmdTaskStart('Blocked work', { agent: 'one' })
    cmdTaskNote('Not settled', { agent: 'one', as: 'question' })
    cmdTaskStart('Ready work', { agent: 'two' })
    const blocked = taskOf('one').id
    const ready = taskOf('two').id
    cmdTaskDone(ready, 'Finished')
    expect(() => cmdTaskDone(blocked, 'Finished')).toThrow('exit 1')
    expect(listOpenTasks(root).map(({ task }) => task.id)).toEqual([blocked])
  })
})

describe('AI tools', () => {
  it('credit work to the app, reopen its unfinished task and share the command line rules', async () => {
    const { call, close } = await connect()
    try {
      const first = await call('esc_task_start', { request: 'Add checkout' })
      const again = await call('esc_task_start', { request: 'Something else' })
      expect(again.data).toMatchObject({ success: true, taskId: first.data.taskId, existing: true })
      expect(listOpenTasks(root)).toHaveLength(1)

      const decided = await call('esc_decide', { decision: 'Charge on the server', rationale: 'Safer' })
      expect(decided.data.taskId).toBe(first.data.taskId)
      const node = new JsonlStore(root).getNode(decided.data.decisionId) as any
      expect(node.agentId).toBe('test-editor')
      const file = fs.readdirSync(path.join(root, '.esc', 'decisions'))[0]
      expect(fs.readFileSync(path.join(root, '.esc', 'decisions', file), 'utf-8')).toContain('**Agent:** test-editor')

      await call('esc_task_note', { text: 'Write the form', kind: 'next' })
      const brief = (await call('esc_handoff')).data.brief
      expect(brief).toContain('- Write the form')
      expect(brief).toContain('Charge on the server (Safer) (test-editor)')

      const named = await call('esc_decide', { decision: 'Other', rationale: 'Other', agentId: 'helper' })
      expect(named.data.taskId).toBeUndefined()
    } finally {
      await close()
    }
  })

  it('warns before editing a file another agent locked, however the path is written', async () => {
    const { call, close } = await connect()
    try {
      await call('esc_acquire_lease', { resourcePath: 'src', agentId: 'one', sessionId: 's1', ttlSeconds: 60 })
      for (const file of ['src/a.ts', path.join(root, 'src', 'a.ts')]) {
        const result = await call('esc_preflight', { task: 'Edit', files: [file], agentId: 'two' })
        expect(result.data.allowed).toBe(false)
        expect(result.text).toContain('one')
      }
      const own = await call('esc_preflight', { task: 'Edit', files: ['src/a.ts'], agentId: 'one' })
      expect(own.data.allowed).toBe(true)
    } finally {
      await close()
    }
  })
})

describe('search after a rebuild', () => {
  it('still finds decisions', async () => {
    await cmdSync({ 'no-llm': true })
    cmdDecide('Charge on the server', {})
    const cards = () => {
      const db = new DB(dbPath(root))
      try {
        return db.getCards('decision').map((card) => card.content)
      } finally {
        db.close()
      }
    }
    expect(cards()).toHaveLength(1)
    await cmdRebuild()
    expect(cards()).toHaveLength(1)
    expect(cards()[0]).toContain('Charge on the server')
    await cmdSync({ 'no-llm': true })
    expect(cards()).toHaveLength(1)
  })
})

describe('history', () => {
  it('records the real branch', () => {
    fs.mkdirSync(path.join(root, '.git'))
    fs.writeFileSync(path.join(root, '.git', 'HEAD'), 'ref: refs/heads/feature/pay\n')
    cmdDecide('Charge on the server', {})
    expect(new Ledger(path.join(root, '.esc', 'ledger')).replay().at(-1)!.branch).toBe('feature/pay')

    // A worktree has a .git file that points to the real folder
    const worktree = path.join(root, 'worktree')
    fs.mkdirSync(path.join(root, '.git', 'worktrees', 'w'), { recursive: true })
    fs.writeFileSync(path.join(root, '.git', 'worktrees', 'w', 'HEAD'), `${'a'.repeat(40)}\n`)
    fs.mkdirSync(worktree)
    fs.writeFileSync(path.join(worktree, '.git'), 'gitdir: ../.git/worktrees/w\n')
    expect(currentBranch(worktree)).toBe('detached at aaaaaaa')
  })
})

describe('saving at the same time', () => {
  let workDir: string
  let script: string
  beforeAll(async () => {
    workDir = fs.mkdtempSync(path.resolve('node_modules', '.esc-writers-'))
    script = path.join(workDir, 'writer.mjs')
    await build({
      stdin: {
        contents: `
          import { cmdDecide } from './packages/cli/src/commands/decide'
          import { cmdTaskNote } from './packages/cli/src/commands/task'
          import { generateKey } from './packages/cli/src/commands/key'
          for (let i = 0; i < 5; i++) {
            cmdDecide('decision ' + process.argv[2] + '-' + i)
            cmdTaskNote('note ' + process.argv[2] + '-' + i)
            generateKey('key ' + process.argv[2] + '-' + i)
          }`,
        resolveDir: path.resolve('.'),
        loader: 'ts',
      },
      alias: { '@esc/dictionary': path.resolve('packages/dictionary/src/index.ts') },
      bundle: true,
      platform: 'node',
      format: 'esm',
      packages: 'external',
      outfile: script,
    })
  })
  afterAll(() => cleanup(workDir))

  it('keeps every note, decision and key from separate programs', async () => {
    cmdTaskStart('Shared work', {})
    const results = await Promise.allSettled(
      [0, 1, 2, 3].map(
        (id) =>
          new Promise<void>((resolve, reject) => {
            const child = spawn(process.execPath, [script, String(id)], { cwd: root })
            let errors = ''
            child.stderr.on('data', (chunk) => (errors += chunk))
            child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(errors))))
          })
      )
    )
    expect(results.filter((result) => result.status === 'rejected')).toEqual([])
    expect(taskOf().notes).toHaveLength(20)
    expect(new Set(taskOf().decisions).size).toBe(20)
    expect(new JsonlStore(root).getNodes('decision')).toHaveLength(20)
    expect(JSON.parse(fs.readFileSync(path.join(root, '.esc', 'keys.json'), 'utf-8'))).toHaveLength(20)
  }, 60_000)
})

describe('storage', () => {
  it('keeps only the newest map copies', async () => {
    const service = new GraphTransactionService(root)
    const total = KEPT_REVISIONS + 3
    for (let i = 1; i <= total; i++) {
      await service.commit({
        operationId: `op-${i}`,
        expectedRevision: i - 1,
        actor: { id: 'test', principalType: 'agent' },
        delta: {},
      })
    }
    const kept = fs.readdirSync(path.join(root, '.esc', 'revisions')).filter((n) => /^\d{12}$/.test(n)).map(Number)
    expect(kept.sort((a, b) => a - b)).toEqual(Array.from({ length: KEPT_REVISIONS }, (_, i) => i + 4))
  })

  it('does not copy the search database again when nothing changed', () => {
    const open = (write = false) => {
      const db = new DB(dbPath(root))
      if (write) db.insertCard('c', 'digest', 'c', 'text', 'c', 1)
      db.close()
    }
    const copied = () => fs.statSync(`${dbPath(root)}.bak`).mtimeMs
    open()
    open()
    const first = copied()
    open()
    expect(copied()).toBe(first)
    open(true)
    open()
    expect(copied()).toBeGreaterThan(first)
    const restored = new DB(`${dbPath(root)}.bak`)
    expect(restored.getCards('digest')).toHaveLength(1)
    restored.close()
  })
})
