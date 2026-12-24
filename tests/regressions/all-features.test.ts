import { spawn, spawnSync } from 'child_process'
import * as fs from 'fs'
import * as path from 'path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { JsonlStore, TestIntelligenceEngine, Verifier, ViewRenderer } from '@esc/dictionary'
import { cmdBlast } from '../../packages/cli/src/commands/blast'
import { cmdDecide } from '../../packages/cli/src/commands/decide'
import { cmdDiff } from '../../packages/cli/src/commands/diff'
import { cmdDoctor } from '../../packages/cli/src/commands/doctor'
import { cmdExport } from '../../packages/cli/src/commands/export'
import { cmdTrace } from '../../packages/cli/src/commands/flow'
import { cmdImpact } from '../../packages/cli/src/commands/impact'
import { cmdIncident } from '../../packages/cli/src/commands/incident'
import { cmdInit } from '../../packages/cli/src/commands/init'
import { cmdRepair } from '../../packages/cli/src/commands/repair'
import { cmdSync } from '../../packages/cli/src/commands/sync'
import { createMcpServer } from '../../packages/cli/src/mcp'
import { cleanup, makeTempProject } from '../helpers'

const CLI = path.resolve(__dirname, '../../packages/cli/dist/index.mjs')
const FILES = {
  'src/money.ts': 'export function format(n: number) { return round(n) }\nfunction round(n: number) { return n }\nfunction unused() { return unused }',
  'src/pages/Shop.tsx': `import { format } from '../money'
import { Card } from 'some-package'
function Shop() {
  function handleSave() { console.log(format(1)) }
  function forgotten() { return 2 }
  return <Card onClick={handleSave} />
}
export default Shop`,
  'src/a.ts': 'export const load = () => 1',
  'src/b.ts': 'export const load = () => 2',
  'tests/money.test.ts': "import { format } from '../src/money'\nit('formats', () => { format(1) })",
  'schema.sql': `CREATE TABLE IF NOT EXISTS public.jobs (
  id uuid PRIMARY KEY, -- the job; (not the bill)
  bill_number text NOT NULL,
  UNIQUE (bill_number)
);
create table "public"."customers" ( id uuid, name text );`,
}

let root: string
let output: string[]
beforeEach(async () => {
  root = makeTempProject()
  output = []
  vi.spyOn(process, 'cwd').mockReturnValue(root)
  vi.spyOn(console, 'log').mockImplementation((line = '') => void output.push(String(line)))
  vi.spyOn(console, 'error').mockImplementation(() => {})
  write(FILES)
  await cmdSync({ 'no-llm': true })
  output = []
})
afterEach(() => {
  vi.restoreAllMocks()
  cleanup(root)
})

const write = (files: Record<string, string>) => {
  for (const [file, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    fs.writeFileSync(path.join(root, file), content)
  }
}
const links = () => new JsonlStore(root).getEdges().map((edge) => `${edge.from} ${edge.kind} ${edge.to}`).sort()
const ids = () => new Set(new JsonlStore(root).getNodes().map((node) => node.id))
const cli = (args: string[], input?: string) =>
  spawnSync(process.execPath, [CLI, ...args], { cwd: root, input, encoding: 'utf8', timeout: 30_000 })

describe('esc repair', () => {
  it('keeps links to packages and from tests, and removes only broken ones', async () => {
    new TestIntelligenceEngine(root).discoverTests()
    const before = links()
    expect(before).toContain('component:src/pages/Shop.tsx#Shop renders component:Card')
    expect(before.some((link) => link.startsWith('test:') && link.endsWith(' covers file:src/money.ts'))).toBe(true)

    const store = new JsonlStore(root)
    store.upsertEdge({ from: 'file:src/a.ts', to: 'file:src/gone.ts', kind: 'imports', source: 'parsed', resolved: false })
    store.upsertEdge({ from: 'file:src/a.ts', to: 'symbol:src/gone.ts#x', kind: 'calls', source: 'parsed', resolved: true })
    await cmdRepair({ auto: true })
    expect(links()).toEqual(before)
  })

  it('reads files that changed or were deleted since the last update', async () => {
    write({ 'src/a.ts': 'export const loadAll = () => 1' })
    fs.rmSync(path.join(root, 'src/b.ts'))
    await cmdRepair({ dryRun: true })
    expect(ids()).toContain('file:src/b.ts')
    await cmdRepair()
    expect(ids()).toContain('symbol:src/a.ts#loadAll')
    expect(ids()).not.toContain('symbol:src/a.ts#load')
    expect([...ids()].filter((id) => id.includes('src/b.ts'))).toEqual([])
  })
})

describe('finding things by name', () => {
  it('accepts a short name, and asks which one when several have it', () => {
    cmdImpact('format')
    expect(output.join('\n')).toContain('symbol:src/money.ts#format')
    expect(output.join('\n')).toContain('symbol:src/pages/Shop.tsx#')
    cmdImpact('money.ts')
    expect(output.at(-1)).toContain('file:src/money.ts')
    expect(() => cmdImpact('load')).toThrow(/several things[\s\S]*src\/a\.ts#load[\s\S]*src\/b\.ts#load/)
    expect(() => cmdImpact('nothing')).toThrow('Nothing on the map is called "nothing"')
  })

  it('traces from one thing to another', async () => {
    await cmdTrace('Shop.tsx -> money.ts')
    expect(output.join('\n')).toContain('file:src/money.ts')
    await expect(cmdTrace('money.ts -> Shop.tsx')).rejects.toThrow('does not lead to')
    await expect(cmdTrace('nothing -> money.ts')).rejects.toThrow('Nothing on the map')
  })
})

it('lists only functions that nothing uses', () => {
  const unused = new Verifier(root).verify().filter((item) => item.type === 'dead-export').map((item) => /"(\w+)"/.exec(item.message)?.[1])
  expect(unused).toContain('forgotten')
  expect(unused).not.toContain('handleSave')
  expect(unused).not.toContain('format')
})

it('puts SQL tables on the map, with or without a schema name', () => {
  const tables = new JsonlStore(root).getNodes('table') as unknown as Array<{ name: string; columns: string[] }>
  expect(tables.map((table) => table.name).sort()).toEqual(['customers', 'jobs'])
  expect(tables.find((table) => table.name === 'jobs')?.columns).toEqual(['id', 'bill_number'])
})

it('saves what esc watch sees to the map', async () => {
  const watch = spawn(process.execPath, [CLI, 'watch'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] })
  try {
    let printed = ''
    watch.stdout.on('data', (data) => (printed += data))
    await vi.waitFor(() => expect(printed).toContain('Watching'), { timeout: 15_000 })
    write({ 'src/a.ts': 'export const watched = () => 1' })
    fs.rmSync(path.join(root, 'src/b.ts'))
    await vi.waitFor(
      () => {
        expect(ids()).toContain('symbol:src/a.ts#watched')
        expect(ids()).not.toContain('file:src/b.ts')
      },
      { timeout: 15_000, interval: 200 }
    )
  } finally {
    const ended = new Promise((resolve) => watch.once('exit', resolve))
    watch.kill()
    await ended
  }
}, 40_000)

it('keeps the map out of git, but not decisions, history and rules', async () => {
  await cmdInit({ yes: true })
  cmdDecide('Round once', { on: 'format' })
  write({ '.esc/rules.yml': 'rules: []' })
  const git = (...args: string[]) => spawnSync('git', args, { cwd: root, encoding: 'utf8' }).stdout
  git('init', '-q')
  git('add', '-A', '.esc')
  const kept = git('ls-files', '.esc').trim().split('\n').map((file) => file.replace(/decisions\/.*/, 'decisions/*'))
  expect([...new Set(kept)].sort()).toEqual(
    ['.esc/.gitignore', '.esc/AGENTS.esc.md', '.esc/decisions/*', '.esc/ledger/events.jsonl', '.esc/rules.yml']
  )
  write({ '.esc/.gitignore': 'mine' })
  await cmdInit({ yes: true })
  expect(fs.readFileSync(path.join(root, '.esc/.gitignore'), 'utf8')).toBe('mine')
})

it('shows folders and which ones use each other', () => {
  const store = new JsonlStore(root)
  const view = (viewKind: 'structure' | 'matrix' | 'data') =>
    new ViewRenderer(store).render({ store, viewKind, detailLevel: 0, outputFormat: 'mermaid' })
  expect(view('structure').elements.map((item) => item.label)).toEqual(expect.arrayContaining(['src', 'src/pages', 'tests']))
  expect(view('structure').edges).toContainEqual(expect.objectContaining({ from: 'module:src', to: 'module:src/pages' }))
  expect(view('matrix').edges.map((edge) => `${edge.from} ${edge.to}`).sort()).toEqual([
    'module:src/pages module:src',
    'module:tests module:src',
  ])
  expect(view('data').elements.map((item) => item.label).sort()).toEqual(['customers', 'jobs'])
})

describe('wrong input', () => {
  it('is refused instead of answered with something else', async () => {
    await expect(cmdDiff({ from: 'rev-1', to: 'rev-99' })).rejects.toThrow('There is no version "rev-99"')
    expect(() => cmdExport({ format: 'pdf' as never })).toThrow('Unknown format "pdf"')
    await expect(cmdIncident('declare', 'x', { severity: 'banana' as never })).rejects.toThrow('Unknown severity "banana"')
    expect(() => cmdDecide('x', { on: 'src/none.ts' })).toThrow('The decision was not saved')
    expect(fs.readdirSync(path.join(root, '.esc/decisions'))).toEqual([])
    await cmdIncident('declare', 'Slow page', { severity: 'low' })
    await cmdIncident('list')
    expect(output.at(-1)).toContain('[LOW]')
    await expect(cmdBlast('nothingLikeThis')).rejects.toThrow('Nothing on the map')
  })

  it('makes doctor fail in a project without Esc', async () => {
    const empty = makeTempProject()
    fs.rmSync(path.join(empty, '.esc'), { recursive: true, force: true })
    vi.spyOn(process, 'cwd').mockReturnValue(empty)
    vi.spyOn(process, 'exit').mockImplementation((code) => {
      throw new Error(`exit ${code}`)
    })
    await expect(cmdDoctor()).rejects.toThrow('exit 1')
    expect(fs.existsSync(path.join(empty, '.esc'))).toBe(false)
    cleanup(empty)
  })

  it('ends the command with a failure', () => {
    for (const args of [['blast', 'nothingLikeThis'], ['flow', 'nothingLikeThis'], ['job', 'complete', 'claim-none'], ['locks', 'release', 'x']]) {
      expect([args[0], cli(args).status]).toEqual([args[0], 1])
    }
  }, 40_000)
})

it('runs every command piped into the interactive shell, in order', () => {
  const done = cli(['interactive'], 'impact format\nblast nothingLikeThis\nstatus\n')
  expect(done.stderr).not.toContain('ERR_USE_AFTER_CLOSE')
  expect(done.status).toBe(0)
  expect(done.stdout.indexOf('symbol:src/money.ts#format')).toBeGreaterThan(0)
  expect(done.stdout.lastIndexOf('Files Indexed')).toBeGreaterThan(done.stdout.indexOf('symbol:src/money.ts#format'))
}, 40_000)

it('answers agents honestly', async () => {
  const server = createMcpServer({ projectRoot: root, allowWrite: true })
  const [near, far] = InMemoryTransport.createLinkedPair()
  const client = new Client({ name: 'test', version: '1' })
  await Promise.all([server.connect(far), client.connect(near)])
  const call = async (name: string, args: Record<string, unknown>) => {
    const result = await client.callTool({ name, arguments: args })
    return { failed: Boolean(result.isError), text: (result.content as Array<{ text: string }>)[0].text }
  }
  try {
    expect(await call('esc_impact', { target: 'nothingLikeThis' })).toEqual({
      failed: true,
      text: "Nothing on the map is called 'nothingLikeThis'",
    })
    expect((await call('esc_view', { kind: 'nope' })).failed).toBe(true)
    expect(JSON.parse((await call('esc_trace', { from: 'src/pages/Shop.tsx', to: 'src/money.ts' })).text).path.at(-1)).toBe('file:src/money.ts')

    const failed = await Promise.all([
      call('esc_job_complete', { claimId: 'claim-none' }),
      call('esc_release_lease', { resourcePath: 'src/money.ts', agentId: 'a', sessionId: 'a' }),
    ])
    expect(failed.map((result) => result.failed)).toEqual([true, true])
    expect((await call('esc_acquire_lease', { resourcePath: 'src/money.ts', agentId: 'a', sessionId: 'a' })).failed).toBe(false)
    expect((await call('esc_acquire_lease', { resourcePath: 'src/money.ts', agentId: 'b', sessionId: 'b' })).failed).toBe(true)

    const { taskId } = JSON.parse((await call('esc_task_start', { request: 'Round prices', agentId: 'a' })).text)
    const submitted = await call('esc_task_implementation_submitted', {
      taskId, touchedFiles: ['src/money.ts'], operationId: 'op-1', agentId: 'a',
    })
    expect(JSON.parse(submitted.text).task.status).toBe('ready_for_verification')
    expect((await call('esc_handoff', { agentId: 'a' })).text).toContain('src/money.ts')
    expect((await call('esc_task_done', { id: taskId, summary: 'Done', agentId: 'a' })).failed).toBe(false)
  } finally {
    await client.close()
    await server.close()
  }
})
