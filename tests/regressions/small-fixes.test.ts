import { spawnSync } from 'child_process'
import * as fs from 'fs'
import * as net from 'net'
import * as path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Graph, JsonlStore, PlanNext, PlanSubmit } from '@esc/dictionary'
import { cmdContext } from '../../packages/cli/src/commands/context'
import { cmdHistory } from '../../packages/cli/src/commands/history'
import { createEscServer } from '../../packages/cli/src/commands/serve'
import { cleanup, makeTempProject } from '../helpers'

const CLI = path.resolve('packages/cli/dist/index.mjs')

let root: string
let output: string[]
beforeEach(() => {
  root = makeTempProject()
  output = []
  vi.spyOn(process, 'cwd').mockReturnValue(root)
  vi.spyOn(console, 'log').mockImplementation((line) => void output.push(String(line)))
  vi.spyOn(console, 'error').mockImplementation((line) => void output.push(String(line)))
})
afterEach(() => {
  vi.restoreAllMocks()
  cleanup(root)
})

describe('history filters', () => {
  it('refuses filters the API does not know instead of ignoring them', async () => {
    const server = await createEscServer({ port: 0, projectRoot: root })
    try {
      const get = (query: string) => fetch(`http://127.0.0.1:${server.port}/api/history${query}`)
      for (const query of ['?kind=typo', '?limit=abc', '?limit=0', '?limit=-3', '?limit=1.5']) {
        const res = await get(query)
        expect(res.status, query).toBe(400)
      }
      expect((await (await get('?kind=typo')).json()).error).toContain('ledger, revision, task, decision, handoff')
      for (const query of ['', '?kind=task&limit=5', '?kind=&limit=']) expect((await get(query)).status, query).toBe(200)
    } finally {
      await server.close()
    }
  })

  it('refuses them on the command line too', () => {
    vi.spyOn(process, 'exit').mockImplementation((code) => { throw new Error(`exit ${code}`) })
    expect(() => cmdHistory({ kind: 'typo' })).toThrow('exit 1')
    expect(output.join()).toContain('ledger, revision, task, decision, handoff')
    expect(() => cmdHistory({ limit: NaN })).toThrow('exit 1')
    expect(() => cmdHistory({ kind: 'task', limit: 5 })).not.toThrow()
  })
})

it('shows what a decision says in the context for a task', async () => {
  new JsonlStore(root).upsertNodes([
    { id: 'decision:7', kind: 'decision', text: 'Refunds go through the ledger', date: '2026-01-02', status: 'accepted', linkedNodes: [], source: 'declared' } as never,
  ])
  await cmdContext({ task: 'refunds ledger' })
  expect(output.join('\n')).toMatch(/decision:7\n\s+Says:\s+Refunds go through the ledger/)
})

describe('plans', () => {
  const branches = (projectRoot?: string) => {
    const submitted = new PlanSubmit({}, new Graph(), projectRoot).submit({ goal: 'Add refunds', budget: 100 })
    const next = new PlanNext(new Graph(), {} as never, projectRoot).next('Add refunds')
    return [submitted.event.branch, submitted.projection.branch, next.event.branch]
  }

  it('name the branch that is checked out', () => {
    fs.mkdirSync(path.join(root, '.git'))
    fs.writeFileSync(path.join(root, '.git', 'HEAD'), 'ref: refs/heads/feature/refunds\n')
    expect(branches(root)).toEqual(Array(3).fill('feature/refunds'))
    expect(branches()).toEqual(Array(3).fill('feature/refunds'))
  })

  it('do not guess a branch outside Git', () => {
    expect(branches(root)).toEqual(Array(3).fill('unknown'))
  })
})

describe('esc serve', () => {
  const pidFile = () => path.join(root, '.esc', 'daemon.pid')
  const env = { ...process.env, ESC_API_KEY: '', PORT: '' }
  let holder: net.Server
  let port: number
  beforeEach(async () => {
    holder = net.createServer()
    await new Promise<void>((resolve) => holder.listen(0, '127.0.0.1', resolve))
    port = (holder.address() as net.AddressInfo).port
  })
  afterEach(() => {
    holder.close()
  })
  const serve = (...args: string[]) =>
    spawnSync(process.execPath, [CLI, 'serve', '--port', String(port), ...args], { cwd: root, env, encoding: 'utf8', timeout: 15_000 })

  it('does not claim to be running when the port is taken', () => {
    fs.writeFileSync(pidFile(), '123456')
    expect(serve().status).toBe(1)
    expect(fs.readFileSync(pidFile(), 'utf8')).toBe('123456') // Still the server that is really running
  })

  it('says so when the background server could not start', () => {
    const started = serve('--daemon')
    expect(started.status).toBe(1)
    expect(started.stdout + started.stderr).toMatch(/could not start/i)
    expect(fs.existsSync(pidFile())).toBe(false)
  })

  it('records the background server once it answers, and stops it', async () => {
    await new Promise((resolve) => holder.close(resolve))
    const started = serve('--daemon')
    expect(started.stdout + started.stderr).toContain('running in the background')
    expect(started.status).toBe(0)
    const pid = Number(fs.readFileSync(pidFile(), 'utf8'))
    try {
      expect((await fetch(`http://127.0.0.1:${port}/api/health`)).status).toBe(200)
      expect(serve('--stop').stdout).toContain(String(pid))
      expect(fs.existsSync(pidFile())).toBe(false)
    } finally {
      try { process.kill(pid) } catch { /* Already stopped */ }
    }
  })
})
