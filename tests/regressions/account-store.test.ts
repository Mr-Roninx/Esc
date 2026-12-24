import * as crypto from 'crypto'
import * as fs from 'fs'
import * as net from 'net'
import * as path from 'path'
import { createRequire } from 'module'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Client as PgClient } from 'pg'
import { clearAuthLockoutsForTest } from '../../packages/cli/src/auth/users'
import { cmdAuth } from '../../packages/cli/src/commands/auth'
import { createEscServer, type ServeHandle } from '../../packages/cli/src/commands/serve'
import { cleanup, makeTempProject } from '../helpers'

const { Client } = createRequire(path.resolve('packages/cli/package.json'))('pg') as typeof import('pg')

const PASSWORD = 'a-long-test-password'
const WEBHOOK_SECRET = 'test-webhook-secret'
const roots: string[] = []
const servers: ServeHandle[] = []

async function start(root = newRoot()): Promise<ServeHandle & { root: string }> {
  const server = await createEscServer({ port: 0, projectRoot: root, rateLimitPerMinute: 1000 })
  servers.push(server)
  return Object.assign(server, { root })
}
function newRoot(): string {
  const root = makeTempProject()
  roots.push(root)
  return root
}
const post = (server: ServeHandle, route: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(`http://127.0.0.1:${server.port}${route}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
const get = (server: ServeHandle, route: string, token?: string) =>
  fetch(`http://127.0.0.1:${server.port}${route}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} })
const signUp = (server: ServeHandle, email: string) =>
  post(server, '/api/auth/signup', { name: 'Test', email, password: PASSWORD })
const signIn = (server: ServeHandle, email: string, password = PASSWORD) =>
  post(server, '/api/auth/login', { email, password })
const bearer = (token: string) => ({ Authorization: `Bearer ${token}` })

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()))
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  clearAuthLockoutsForTest()
  roots.splice(0).forEach(cleanup)
})

describe('account store settings', () => {
  it('ignores the DATABASE_URL of the project Esc runs in', async () => {
    vi.stubEnv('ESC_ACCOUNT_STORE', '')
    vi.stubEnv('DATABASE_URL', 'postgresql://app:secret@127.0.0.1:1/app')
    expect((await signUp(await start(), 'a@example.com')).status).toBe(201)
  })

  it.each([
    ['something', 'postgresql://u:hidden-pw@127.0.0.1:1/x', /"files" or "postgres"/],
    ['postgres', '', /DATABASE_URL/],
    ['postgres', 'u:hidden-pw@nowhere', /not a valid|must start/],
    ['postgres', 'https://u:hidden-pw@example.com', /postgresql:\/\//],
    ['postgres', 'postgresql://u:hidden-pw@127.0.0.1:1/x', /could not be loaded/],
  ])('refuses to start with store "%s" and address "%s"', async (store, url, message) => {
    vi.stubEnv('ESC_ACCOUNT_STORE', store)
    vi.stubEnv('DATABASE_URL', url)
    const error: Error = await start().then(() => { throw new Error('it started') }, (e) => e)
    expect(error.message).toMatch(message)
    expect(error.message).not.toContain('hidden-pw')
  })
})

// Needs a Postgres on this computer that may be written to, for example:
// ESC_TEST_DATABASE_URL=postgresql://postgres:pw@127.0.0.1:55439/postgres
const adminUrl = process.env.ESC_TEST_DATABASE_URL
if (adminUrl && !['127.0.0.1', 'localhost'].includes(new URL(adminUrl).hostname)) {
  throw new Error('ESC_TEST_DATABASE_URL must be on this computer')
}

describe.skipIf(!adminUrl)('accounts in Postgres', () => {
  const database = `esc_test_${crypto.randomBytes(6).toString('hex')}`
  let admin: PgClient
  let sql: PgClient
  let proxy: net.Server
  let reachable = true
  const connections = new Set<net.Socket>()
  const cutOff = () => {
    reachable = false
    for (const socket of connections) socket.destroy()
  }

  beforeAll(async () => {
    admin = new Client({ connectionString: adminUrl })
    await admin.connect()
    await admin.query(`create database ${database}`)
    const url = new URL(adminUrl!)
    url.pathname = `/${database}`
    sql = new Client({ connectionString: url.toString() })
    await sql.connect()
    const target = { host: url.hostname, port: Number(url.port || 5432) }
    proxy = net.createServer((socket) => {
      if (!reachable) return void socket.destroy()
      const upstream = net.connect(target)
      connections.add(socket)
      const end = () => { connections.delete(socket); socket.destroy(); upstream.destroy() }
      for (const side of [socket, upstream]) side.on('error', end).on('close', end)
      socket.pipe(upstream).pipe(socket)
    })
    await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve))
    url.hostname = '127.0.0.1'
    url.port = String((proxy.address() as net.AddressInfo).port)
    proxyUrl = url.toString()
  })
  let proxyUrl = ''
  afterAll(async () => {
    proxy.close()
    await sql.end()
    await admin.query(`drop database ${database}`)
    await admin.end()
  })
  beforeEach(() => {
    reachable = true
    vi.stubEnv('ESC_ACCOUNT_STORE', 'postgres')
    vi.stubEnv('DATABASE_URL', proxyUrl)
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
  })
  afterEach(async () => {
    await sql.query('drop table if exists esc_accounts, esc_billing_history')
  })

  it('keeps accounts, sign-ins and keys when the disk is lost', async () => {
    const first = await start()
    const { token: sessionToken } = await (await signUp(first, 'a@example.com')).json()
    const { token } = await (await post(first, '/api/auth/cli-token', {}, bearer(sessionToken))).json()
    await first.close()

    const second = await start()
    expect((await signIn(second, 'a@example.com')).status).toBe(200)
    expect((await signIn(second, 'a@example.com', 'wrong-password')).status).toBe(401)
    expect((await get(second, '/api/auth/me', sessionToken)).status).toBe(200)
    expect((await get(second, '/api/account/plan', token)).status).toBe(200)
    expect((await signUp(second, 'a@example.com')).status).toBe(409)
  })

  it('takes over accounts already in the files when the database is empty', async () => {
    vi.stubEnv('ESC_ACCOUNT_STORE', 'files')
    const before = await start()
    await signUp(before, 'a@example.com')
    await before.close()
    vi.stubEnv('ESC_ACCOUNT_STORE', 'postgres')
    await (await start(before.root)).close()
    expect((await signIn(await start(), 'a@example.com')).status).toBe(200)
  })

  it('does not report or keep an account the database refused', async () => {
    const server = await start()
    await signUp(server, 'first@example.com')
    await sql.query(`create function refuse() returns trigger language plpgsql as $$ begin raise exception 'disk full'; end $$;
      create trigger refuse before insert or update on esc_accounts for each row execute function refuse()`)
    const refused = await signUp(server, 'a@example.com')
    expect(refused.status).toBe(503)
    expect(refused.headers.get('set-cookie')).toBeNull()
    expect(await refused.json()).toEqual({ error: expect.stringMatching(/try again/i) })
    expect(fs.readFileSync(path.join(server.root, '.esc/users.json'), 'utf-8')).not.toContain('a@example.com')

    await sql.query('drop function refuse() cascade')
    expect((await signUp(server, 'a@example.com')).status).toBe(201)
    expect((await signIn(server, 'first@example.com')).status).toBe(200)
  })

  it('answers 503 while the database is away, stays healthy, and recovers', async () => {
    const server = await start()
    await signUp(server, 'a@example.com')
    cutOff()
    const away = await signIn(server, 'a@example.com')
    expect(away.status).toBe(503)
    expect(away.headers.get('retry-after')).toBe('5')
    expect((await get(server, '/api/health')).status).toBe(200)
    expect((await get(server, '/api/billing/plans')).status).toBe(200)
    reachable = true
    expect((await signIn(server, 'a@example.com')).status).toBe(200)
  })

  it('shares changes between two servers', async () => {
    const [a, b] = [await start(), await start()]
    const { token: sessionToken } = await (await signUp(a, 'a@example.com')).json()
    expect((await get(b, '/api/auth/me', sessionToken)).status).toBe(200)
    await post(b, '/api/auth/logout', {}, bearer(sessionToken))
    expect((await get(a, '/api/auth/me', sessionToken)).status).toBe(401)
  })

  it('loses no confirmed account when two servers are written to at once', async () => {
    const pair = [await start(), await start()]
    const emails = Array.from({ length: 24 }, (_, i) => `user${i}@example.com`)
    const statuses = await Promise.all(emails.map(async (email, i) => (await signUp(pair[i % 2], email)).status))
    expect(statuses.every((status) => status === 201 || status === 503)).toBe(true)
    expect(statuses).toContain(201)

    const fresh = await start()
    for (const [i, email] of emails.entries()) {
      expect([email, (await signIn(fresh, email)).status]).toEqual([email, statuses[i] === 201 ? 200 : 401])
    }
  })

  it('credits a payment once, also after a restart', async () => {
    vi.stubEnv('RAZORPAY_KEY_ID', 'rzp_test_local')
    vi.stubEnv('RAZORPAY_KEY_SECRET', 'local')
    vi.stubEnv('RAZORPAY_WEBHOOK_SECRET', WEBHOOK_SECRET)
    const first = await start()
    const { token: sessionToken, user } = await (await signUp(first, 'a@example.com')).json()
    const event = JSON.stringify({
      event: 'payment.captured',
      payload: { payment: { entity: { id: 'pay_1', order_id: 'order_1', amount: 14900, currency: 'INR', notes: { keyId: user.billingKeyId, tier: 'pro' } } } },
    })
    const signature = crypto.createHmac('sha256', WEBHOOK_SECRET).update(event).digest('hex')
    const pay = (server: ServeHandle) => post(server, '/api/billing/webhook', event, { 'x-razorpay-signature': signature })

    cutOff()
    expect((await pay(first)).status).toBe(503) // So the payment provider sends it again
    reachable = true
    expect((await pay(first)).status).toBe(200)
    await first.close()

    const second = await start()
    expect((await (await pay(second)).json()).details).toEqual({ idempotentDuplicate: true })
    const status = await (await get(second, '/api/billing/status', sessionToken)).json()
    expect(status.billing.tier).toBe('pro')
    expect(status.recentActivity.filter((entry: { op: string }) => entry.op === 'upgrade_to_pro')).toHaveLength(1)
  })

  describe('owner commands', () => {
    let output: string[]
    beforeEach(() => {
      output = []
      vi.spyOn(console, 'log').mockImplementation((line) => void output.push(String(line)))
      vi.mocked(console.error).mockImplementation((line) => void output.push(String(line)))
      vi.spyOn(process, 'exit').mockImplementation((code) => {
        throw new Error(`exit ${code}`)
      })
    })

    it('make a reset link that works on the running server', async () => {
      const server = await start()
      await signUp(server, 'a@example.com')
      // Accounts of the folder the command runs in must not reach the live database
      const elsewhere = newRoot()
      fs.mkdirSync(path.join(elsewhere, '.esc'), { recursive: true })
      const own = JSON.stringify([{ id: 'local', email: 'local@example.com' }])
      fs.writeFileSync(path.join(elsewhere, '.esc/users.json'), own)

      await cmdAuth(['reset-password', 'a@example.com'], { url: 'https://esc.example.com' }, elsewhere)
      const token = output.join('\n').match(/https:\/\/esc\.example\.com\/reset-password\?token=(esc_rst_\w+)/)?.[1]
      const reset = await post(server, '/api/auth/reset-password', { token, newPassword: 'another-long-password' })
      expect(reset.status).toBe(200)
      expect((await signIn(server, 'a@example.com', 'another-long-password')).status).toBe(200)
      expect((await signIn(server, 'a@example.com')).status).toBe(401)
      expect(fs.readFileSync(path.join(elsewhere, '.esc/users.json'), 'utf-8')).toBe(own)
      const { rows } = await sql.query("select content from esc_accounts where name = 'users.json'")
      expect(rows[0].content).not.toContain('local@example.com')
    })

    it('ask for the website address instead of making a link that cannot work', async () => {
      vi.stubEnv('ESC_PUBLIC_ORIGIN', '')
      vi.stubEnv('ESC_ALLOWED_ORIGINS', '')
      await expect(cmdAuth(['reset-password', 'a@example.com'], {}, newRoot())).rejects.toThrow('exit 1')
      expect(output.join('\n')).toContain('--url')
    })

    it('delete an account with its sign-ins and keys, and nobody else’s', async () => {
      const server = await start()
      const { token: session } = await (await signUp(server, 'a@example.com')).json()
      const { token: key } = await (await post(server, '/api/auth/cli-token', {}, bearer(session))).json()
      await signUp(server, 'b@example.com')

      await expect(cmdAuth(['delete-account', 'a@example.com'], {}, newRoot())).rejects.toThrow('exit 1')
      expect((await signIn(server, 'a@example.com')).status).toBe(200)

      await cmdAuth(['delete-account', 'a@example.com'], { yes: true }, newRoot())
      expect((await signIn(server, 'a@example.com')).status).toBe(401)
      expect((await get(server, '/api/auth/me', session)).status).toBe(401)
      expect((await get(server, '/api/account/plan', key)).status).toBe(401)
      expect((await signIn(server, 'b@example.com')).status).toBe(200)
      const { rows } = await sql.query('select content from esc_accounts')
      expect(rows.map((row) => row.content).join()).not.toContain('a@example.com')
    })
  })

  it('counts a usage report once, also after a restart', async () => {
    const first = await start()
    const { token: sessionToken } = await (await signUp(first, 'a@example.com')).json()
    const { token } = await (await post(first, '/api/auth/cli-token', {}, bearer(sessionToken))).json()
    const report = { id: crypto.randomUUID(), commands: { search: 3 } }
    const { remaining } = await (await post(first, '/api/account/usage', report, bearer(token))).json()
    await first.close()
    const second = await start()
    const again = await (await post(second, '/api/account/usage', report, bearer(token))).json()
    expect(again.remaining).toBe(remaining)
    expect(again.remaining).toBeLessThan(again.quota)
    const { rows } = await sql.query('select entry from esc_billing_history')
    expect(rows).toHaveLength(1)
  })

  it('never replaces saved accounts with a damaged file', async () => {
    const server = await start()
    await signUp(server, 'a@example.com')
    fs.writeFileSync(path.join(server.root, '.esc/users.json'), '[{"broken')
    expect((await signIn(server, 'a@example.com')).status).toBe(503)
    expect((await signIn(server, 'a@example.com')).status).toBe(200)
  })
})
