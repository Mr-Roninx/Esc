import * as fs from 'fs'
import * as http from 'http'
import * as path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { parseAccountServer } from '../../packages/cli/src/account/client'
import { readBillingAudit, setPaymentStatus, upgradeKeyTier } from '../../packages/cli/src/billing/quota'
import { SimulatedBillingProvider } from '../../packages/cli/src/billing/provider'
import { cmdApi } from '../../packages/cli/src/commands/api'
import { generateKey, loadKeys, revokeKey, saveKeys } from '../../packages/cli/src/commands/key'
import { createEscServer } from '../../packages/cli/src/commands/serve'
import { loadConfig, saveConfig } from '../../packages/cli/src/config'
import { CliDispatcher } from '../../packages/cli/src/interface/dispatcher'
import { evaluateCliGates, resolveCommandPolicy, usageCost, usageName } from '../../packages/cli/src/interface/gates'
import { cleanup, makeTempProject } from '../helpers'

let serverRoot: string
let project: string
let laptop: string
let desktop: string
let server: Awaited<ReturnType<typeof createEscServer>>
let account: ReturnType<typeof generateKey>
let ran: string[]
let messages: string[]
const extra: http.Server[] = []

beforeEach(async () => {
  serverRoot = makeTempProject()
  project = makeTempProject()
  laptop = makeTempProject()
  desktop = makeTempProject()
  account = generateKey('account', undefined, serverRoot)
  server = await createEscServer({ projectRoot: serverRoot, port: 0, host: '127.0.0.1' })
  ran = []
  messages = []
  vi.stubEnv('ESC_API_KEY', '')
  vi.stubEnv('ESC_ACCOUNT_URL', `http://127.0.0.1:${server.port}`)
  vi.stubEnv('ESC_CONFIG_DIR', laptop)
  vi.spyOn(console, 'log').mockImplementation((...line) => void messages.push(line.join(' ')))
  vi.spyOn(console, 'error').mockImplementation((...line) => void messages.push(line.join(' ')))
  vi.spyOn(process, 'exit').mockImplementation((code) => {
    throw new Error(`exit ${code}`)
  })
})
afterEach(async () => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  await server.close()
  for (const s of extra.splice(0)) await new Promise((done) => s.close(done))
  for (const dir of [serverRoot, project, laptop, desktop]) cleanup(dir)
})

const run = async (name: string, root = project) => {
  const dispatcher = new CliDispatcher()
  dispatcher.register({ name, category: 'core', summary: '', usage: '', handler: async () => void ran.push(name) })
  await dispatcher.dispatch([name], { projectRoot: root, throwOnExit: true })
}
const connect = (key = account.key, root = project) => cmdApi(['set', key], {}, root)
const billing = () => loadKeys(serverRoot).find((k) => k.id === account.metadata.id)!.billing!
const stateFile = () => path.join(process.env.ESC_CONFIG_DIR!, 'account.json')
const state = () => JSON.parse(fs.readFileSync(stateFile(), 'utf-8'))
const editRecord = (change: (record: any) => void) => {
  const next = state()
  for (const record of Object.values(next.accounts)) change(record)
  fs.writeFileSync(stateFile(), JSON.stringify(next))
}
const said = (text: string) => messages.some((line) => line.includes(text))
const post = (body: unknown, key = account.key) =>
  fetch(`http://127.0.0.1:${server.port}/api/account/usage`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
/** Something in front of the real server that can misbehave. */
const standIn = async (handler: http.RequestListener) => {
  const s = http.createServer(handler)
  extra.push(s)
  await new Promise<void>((done) => s.listen(0, '127.0.0.1', done))
  return `http://127.0.0.1:${(s.address() as { port: number }).port}`
}

describe('without an account', () => {
  it('allows free commands, counts them on this computer and blocks paid ones', async () => {
    await run('trace')
    await run('trace', desktop) // another project, same computer
    expect(state().free.remaining).toBe(998)
    await expect(run('drift')).rejects.toThrow('needs the Pro plan')
    expect(ran).toEqual(['trace', 'trace'])
    expect(readBillingAudit(10, serverRoot)).toEqual([])
  })

  it('stops at zero and starts again when the month is over', async () => {
    await run('trace')
    const used = state()
    fs.writeFileSync(stateFile(), JSON.stringify({ ...used, free: { ...used.free, remaining: 0 } }))
    await expect(run('trace')).rejects.toThrow('0 of 1,000 actions left')
    await run('serve') // costs nothing
    fs.writeFileSync(
      stateFile(),
      JSON.stringify({ ...used, free: { remaining: 0, periodEnd: new Date(Date.now() - 1000).toISOString() } })
    )
    await run('trace')
    expect(state().free.remaining).toBe(999)
  })

  it('checks nothing when no account server is set', async () => {
    vi.stubEnv('ESC_ACCOUNT_URL', '')
    await run('drift')
    expect(ran).toEqual(['drift'])
    expect(fs.existsSync(stateFile())).toBe(false)
  })
})

describe('connected to an account', () => {
  it('uses the paid plan in every project and reports usage by command name only', async () => {
    upgradeKeyTier(account.metadata.id, 'pro', {}, serverRoot)
    await connect()
    await run('drift')
    await run('trace', desktop)
    expect(billing().creditsRemaining).toBe(100000 - 3)
    expect(readBillingAudit(10, serverRoot, account.metadata.id).slice(-2)).toMatchObject([
      { op: 'cli:drift', amount: 2 },
      { op: 'cli:trace', amount: 1 },
    ])
    expect(loadKeys(project)).toEqual([])
  })

  it('refuses a key the server does not know and saves nothing', async () => {
    await expect(connect(`esc_live_${'0'.repeat(48)}`)).rejects.toThrow('exit 1')
    expect(said("doesn't recognize this key")).toBe(true)
    expect(fs.existsSync(stateFile())).toBe(false)
    expect(loadKeys(project)).toEqual([])
  })

  it('notices a payment straight away', async () => {
    await connect()
    await expect(run('drift')).rejects.toThrow('needs the Pro plan')
    upgradeKeyTier(account.metadata.id, 'pro', {}, serverRoot)
    await run('drift')
    expect(ran).toEqual(['drift'])
  })

  it.each(['past_due', 'canceled'] as const)('falls back to Free when the plan is %s', async (status) => {
    upgradeKeyTier(account.metadata.id, 'pro', {}, serverRoot)
    setPaymentStatus(account.metadata.id, status, serverRoot)
    await connect()
    await run('trace')
    expect(said('Your plan has ended')).toBe(true)
    await expect(run('drift')).rejects.toThrow('needs the Pro plan')
  })

  it('falls back to Free when the key is replaced on the website', async () => {
    upgradeKeyTier(account.metadata.id, 'pro', {}, serverRoot)
    await connect()
    revokeKey(account.metadata.id, serverRoot)
    await run('drift') // last known plan; the server refuses the report
    await expect(run('drift')).rejects.toThrow('needs the Pro plan')
    expect(said('no longer works')).toBe(true)
  })

  it('shares one balance between two computers', async () => {
    const keys = loadKeys(serverRoot)
    keys[0].billing!.creditsRemaining = 3
    saveKeys(keys, serverRoot)
    await connect()
    vi.stubEnv('ESC_CONFIG_DIR', desktop)
    await connect()
    await run('trace')
    await run('trace')
    vi.stubEnv('ESC_CONFIG_DIR', laptop)
    await run('trace')
    expect(billing().creditsRemaining).toBe(0)
    await expect(run('trace')).rejects.toThrow('0 of 1,000 actions left')
  })

  it('accepts an account key from ESC_API_KEY without connecting the computer', async () => {
    upgradeKeyTier(account.metadata.id, 'pro', {}, serverRoot)
    vi.stubEnv('ESC_API_KEY', account.key)
    await run('drift')
    expect(billing().creditsRemaining).toBe(100000 - 2)
    expect(fs.readFileSync(stateFile(), 'utf-8')).not.toContain(account.key)
  })

  it('forgets the key on disconnect, after reporting what was left', async () => {
    await connect()
    await cmdApi(['disconnect'], {}, project)
    expect(fs.readFileSync(stateFile(), 'utf-8')).not.toContain(account.key)
    await run('trace')
    expect(billing().creditsRemaining).toBe(1000)
  })
})

describe('offline', () => {
  beforeEach(async () => {
    upgradeKeyTier(account.metadata.id, 'pro', {}, serverRoot)
    await connect()
  })

  /** Same address, nothing listening. */
  const goOffline = () => server.close()

  it('keeps the plan for seven days and reports the usage later', async () => {
    const port = server.port
    await goOffline()
    await run('drift')
    await run('drift')
    expect(ran).toEqual(['drift', 'drift'])
    server = await createEscServer({ projectRoot: serverRoot, port, host: '127.0.0.1' })
    editRecord((record) => delete record.retryAt)
    await run('trace')
    await run('trace')
    expect(billing().creditsRemaining).toBe(100000 - 6)
  })

  it('uses Free limits after seven days', async () => {
    await goOffline()
    editRecord((record) => (record.plan.checkedAt -= 8 * 24 * 60 * 60 * 1000))
    await run('trace')
    expect(said("hasn't been checked for 7 days")).toBe(true)
    await expect(run('drift')).rejects.toThrow('needs the Pro plan')
  })

  it('counts a report once when the answer is lost', async () => {
    const real = server.port
    let cut = true
    const url = await standIn((req, res) => {
      const forward = http.request(
        { port: real, path: req.url, method: req.method, headers: { ...req.headers, host: `127.0.0.1:${real}` } },
        (answer) => (cut && req.method === 'POST' ? (answer.resume(), res.destroy()) : answer.pipe(res))
      )
      req.pipe(forward)
    })
    vi.stubEnv('ESC_ACCOUNT_URL', url)
    await connect()
    await run('drift')
    expect(billing().creditsRemaining).toBe(100000 - 2)
    cut = false
    editRecord((record) => delete record.retryAt)
    await run('trace')
    await run('trace')
    expect(billing().creditsRemaining).toBe(100000 - 4)
  })

  it('does not follow a redirect with the key', async () => {
    let leaked = false
    const other = await standIn((_req, res) => {
      leaked = true
      res.end('{}')
    })
    const url = await standIn((_req, res) => res.writeHead(307, { Location: other }).end())
    vi.stubEnv('ESC_ACCOUNT_URL', url)
    await expect(connect()).rejects.toThrow('exit 1')
    expect(leaked).toBe(false)
  })
})

describe('projects with their own keys', () => {
  it('keep their own limits and still refuse other keys', async () => {
    const team = generateKey('team', undefined, project)
    upgradeKeyTier(team.metadata.id, 'standard', {}, project)
    saveConfig({ apiKey: team.key, requireApiKey: true }, project)
    await connect()
    await run('flow')
    expect(loadKeys(project)[0].billing!.creditsRemaining).toBe(25000 - 1)
    expect(billing().creditsRemaining).toBe(1000)
    vi.stubEnv('ESC_API_KEY', account.key)
    await expect(run('flow')).rejects.toThrow('Authentication required')
  })

  it('use the account once an old copied website key is replaced', async () => {
    vi.stubEnv('ESC_ACCOUNT_URL', '')
    await connect(`esc_live_${'1'.repeat(48)}`) // how it worked before: saved as a separate Free key
    vi.stubEnv('ESC_ACCOUNT_URL', `http://127.0.0.1:${server.port}`)
    upgradeKeyTier(account.metadata.id, 'pro', {}, serverRoot)
    await connect()
    await run('drift')
    expect(loadConfig({}, project).requireApiKey).toBe(true)
    expect(billing().creditsRemaining).toBe(100000 - 2)
  })

  it('cannot be upgraded with a test payment', async () => {
    const { metadata } = generateKey('k', undefined, project)
    const provider = new SimulatedBillingProvider(project)
    await expect(provider.handleWebhook({ type: 'order.paid', keyId: metadata.id, tier: 'pro' })).rejects.toThrow(
      'Test payments are off'
    )
    await expect(provider.topUp(metadata.id, 10)).rejects.toThrow('Test payments are off')
    expect(loadKeys(project)[0].billing!.tier).toBe('free')
  })
})

describe('usage reports', () => {
  const id = '0190a6c4-3b0e-4c5a-9f0e-6f1d0c1b2a39'

  it('are priced by the server and never go below zero', async () => {
    const answer = await post({ id, commands: { sync: 2, constructor: 1, 'tests-run': 1000 } })
    expect(answer.status).toBe(200)
    expect(await answer.json()).toMatchObject({ tier: 'free', status: 'active', remaining: 0, quota: 1000 })
    expect(billing().creditsRemaining).toBe(0)
  })

  it.each([
    ['a missing id', { commands: { sync: 1 } }],
    ['a negative count', { id, commands: { sync: -5 } }],
    ['a fraction', { id, commands: { sync: 0.5 } }],
    ['a path instead of a name', { id, commands: { '../x': 1 } }],
    ['extra fields', { id, commands: { sync: 1 }, tier: 'pro' }],
  ])('refuse %s', async (_name, body) => {
    expect((await post(body)).status).toBe(400)
    expect(billing().creditsRemaining).toBe(1000)
  })

  it('need a real key', async () => {
    expect((await post({ id, commands: { sync: 1 } }, `esc_live_${'2'.repeat(48)}`)).status).toBe(401)
    expect((await fetch(`http://127.0.0.1:${server.port}/api/account/plan`)).status).toBe(401)
  })

  it('cost the same on both sides', () => {
    for (const [name, options] of [
      ['scan', {}], ['scan', { full: true }], ['tests', {}], ['tests', { run: true }],
      ['quality', {}], ['quality', { quick: true }], ['rebuild', {}], ['migrate', {}], ['trace', {}],
    ] as Array<[string, Record<string, any>]>) {
      expect(usageCost(usageName(name, options))).toBe(resolveCommandPolicy(name, [], options).creditCost)
    }
  })
})

it('only accepts a safe account server address', () => {
  expect(parseAccountServer('https://esc.example.com/app')).toBe('https://esc.example.com')
  for (const bad of ['http://esc.example.com', 'esc.example.com', 'ftp://x']) {
    expect(() => parseAccountServer(bad)).toThrow('ESC_ACCOUNT_URL')
  }
})

it('shows the plan source in gate checks', () => {
  expect(evaluateCliGates({ commandName: 'drift', args: [], options: {}, projectRoot: project })).toMatchObject({
    allowed: false,
    planSource: 'free',
    blockedBy: 'tier',
  })
})
