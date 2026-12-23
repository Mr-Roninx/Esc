import * as crypto from 'crypto'
import * as fs from 'fs'
import * as http from 'http'
import type { Duplex } from 'stream'
import * as path from 'path'
import { execFileSync } from 'child_process'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DB } from '@esc/dictionary'
import { authenticateUserSession, signupUser, issueAccountCliToken } from '../../packages/cli/src/auth/users'
import { generateKey, loadKeys, saveKeys } from '../../packages/cli/src/commands/key'
import { createEscServer, type ServeHandle } from '../../packages/cli/src/commands/serve'
import { cmdSync } from '../../packages/cli/src/commands/sync'
import { LiveClients, createFrameReader, encodeFrame, type LiveClient } from '../../packages/cli/src/live-clients'
import { cleanup, makeTempProject } from '../helpers'

const ADMIN = 'esc_live_test_admin_token_000001'
let root: string
let server: ServeHandle | undefined
let sockets: Duplex[]
let logged: string[]

beforeEach(() => {
  root = makeTempProject()
  sockets = []
  logged = []
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation((...line) => void logged.push(line.join(' ')))
})
afterEach(async () => {
  for (const socket of sockets) socket.destroy()
  await server?.close()
  server = undefined
  vi.restoreAllMocks()
  cleanup(root)
})

const start = async (token?: string) =>
  (server = await createEscServer({ projectRoot: root, port: 0, host: '127.0.0.1', token }))
const get = (route: string, token?: string) =>
  fetch(`http://127.0.0.1:${server!.port}${route}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  })
const signUp = (email: string) => {
  const login = signupUser({ name: 'Test Person', email, password: 'a-long-test-password' }, root).sessionToken
  return { login, cli: issueAccountCliToken(authenticateUserSession(login, root)!, root) }
}

/** Opens /ws and returns the status, plus the frames that arrive. */
const openSocket = (token?: string) =>
  new Promise<{ status: number; socket?: Duplex; frames: Array<{ opcode: number; body: Buffer }> }>((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1',
      port: server!.port,
      path: token ? `/ws?token=${token}` : '/ws',
      headers: {
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Version': '13',
        'Sec-WebSocket-Key': crypto.randomBytes(16).toString('base64'),
      },
    })
    const frames: Array<{ opcode: number; body: Buffer }> = []
    req.on('response', (res) => {
      res.resume()
      resolve({ status: res.statusCode!, frames })
    })
    req.on('upgrade', (_res, socket, head) => {
      sockets.push(socket)
      let pending = head
      const read = () => {
        while (pending.length >= 2) {
          const short = pending[1] & 0x7f
          const offset = short === 126 ? 4 : 2
          const length = short === 126 ? pending.readUInt16BE(2) : short
          if (pending.length < offset + length) return
          frames.push({ opcode: pending[0] & 0x0f, body: pending.subarray(offset, offset + length) })
          pending = pending.subarray(offset + length)
        }
      }
      socket.on('error', () => {})
      socket.on('data', (chunk: Buffer) => {
        pending = Buffer.concat([pending, chunk])
        read()
      })
      read()
      resolve({ status: 101, socket, frames })
    })
    req.on('error', reject)
    req.end()
  })

/** A frame as a browser sends it: always masked. */
const browserFrame = (opcode: number, text = '') => {
  const mask = crypto.randomBytes(4)
  const body = Buffer.from(text).map((byte, i) => byte ^ mask[i % 4])
  return Buffer.concat([Buffer.from([0x80 | opcode, 0x80 | body.length]), mask, body])
}

describe('what an account key can reach', () => {
  it('keeps the server project private from people who sign up', async () => {
    const { login, cli } = signUp('person@example.com')
    await start(ADMIN)
    for (const token of [login, cli.token]) {
      for (const route of ['/api/projects', '/api/graph/3d', '/api/history', '/api/blast?target=x', '/api/jobs', '/api/events', '/api/mcp', '/mcp']) {
        expect([route, (await get(route, token)).status]).toEqual([route, 403])
      }
    }
    expect((await openSocket(cli.token)).status).toBe(403)
    expect((await openSocket(login)).status).toBe(401) // Website sign-ins were never accepted here
    expect((await get('/api/account/usage', cli.token)).status).not.toBe(403)
    expect((await get('/api/projects', ADMIN)).status).toBe(200)
  })

  it('still lets a key created by an administrator read the project', async () => {
    const { key } = generateKey('Build server', undefined, root)
    await start()
    expect((await get('/api/projects', key)).status).toBe(200)
  })
})

describe('live updates', () => {
  const client = (over: Partial<LiveClient>) => {
    const received: string[] = []
    const entry: LiveClient & { closed?: boolean } = {
      ip: '10.0.0.1',
      unsent: () => 0,
      send: (event) => void received.push(event),
      heartbeat: () => true,
      close: () => void (entry.closed = true),
      ...over,
    }
    return { entry, received }
  }

  it('sends plan and key events only to administrators and the key they are about', () => {
    const clients = new LiveClients()
    const admin = client({ role: 'admin' })
    const owner = client({ role: 'operator', keyId: 'key-1' })
    const other = client({ role: 'operator', keyId: 'key-2' })
    for (const { entry } of [admin, owner, other]) clients.add(entry)
    clients.broadcast('billing_updated', {}, 'key-1')
    clients.broadcast('graph_updated', {})
    expect(admin.received).toEqual(['billing_updated', 'graph_updated'])
    expect(owner.received).toEqual(['billing_updated', 'graph_updated'])
    expect(other.received).toEqual(['graph_updated'])
  })

  it('drops clients that stop reading or stop answering', () => {
    const clients = new LiveClients()
    const slow = client({ unsent: () => 5 * 1024 * 1024 })
    const gone = client({ heartbeat: () => false })
    const fine = client({})
    for (const { entry } of [slow, gone, fine]) clients.add(entry)
    clients.broadcast('graph_updated', {})
    expect(slow.entry.closed).toBe(true)
    expect(slow.received).toEqual([])
    clients.heartbeat()
    expect(gone.entry.closed).toBe(true)
    expect(fine.entry.closed).toBeUndefined()
  })

  it('limits connections from one address without affecting others', () => {
    const clients = new LiveClients()
    for (let i = 0; i < 50; i++) clients.add(client({}).entry)
    expect(clients.hasRoomFor('10.0.0.1')).toBe(false)
    expect(clients.hasRoomFor('10.0.0.2')).toBe(true)
  })

  it('refuses the connection after the limit and frees the place when one closes', async () => {
    await start(ADMIN)
    const open = await Promise.all(Array.from({ length: 50 }, () => openSocket(ADMIN)))
    expect(open.every((s) => s.status === 101)).toBe(true)
    expect((await openSocket(ADMIN)).status).toBe(503)
    expect((await get('/api/events', ADMIN)).status).toBe(503)
    open[0].socket!.destroy()
    await vi.waitFor(async () => expect((await openSocket(ADMIN)).status).toBe(101))
  })

  it('answers a ping and confirms a close', async () => {
    await start(ADMIN)
    const { socket, frames } = await openSocket(ADMIN)
    const ended = new Promise((resolve) => socket!.on('end', resolve))
    socket!.write(browserFrame(0x9, 'still here'))
    await vi.waitFor(() => expect(frames.find((f) => f.opcode === 0xa)?.body.toString()).toBe('still here'))
    socket!.write(browserFrame(0x8))
    await ended
    expect(frames.some((f) => f.opcode === 0x8)).toBe(true)
  })

  it('reads frames that arrive in pieces, and ends on ones no browser sends', () => {
    const sent: Buffer[] = []
    const alive = vi.fn()
    const read = createFrameReader((frame) => void sent.push(frame), alive)
    const ping = browserFrame(0x9, 'hi')
    for (const byte of ping) expect(read(Buffer.from([byte]))).toBe(true)
    expect(sent).toEqual([encodeFrame('hi', 0xa)])
    expect(alive).toHaveBeenCalledTimes(1)
    expect(createFrameReader(() => {}, () => {})(encodeFrame('not masked'))).toBe(false)
  })
})

describe('a damaged keys file', () => {
  const keysFile = () => path.join(root, '.esc', 'keys.json')

  it('refuses sign-ups instead of replacing paid accounts, and says why in the server log', async () => {
    const { cli } = signUp('paid@example.com')
    await start(ADMIN)
    const damaged = fs.readFileSync(keysFile(), 'utf-8').slice(0, -20)
    fs.writeFileSync(keysFile(), damaged)

    const signup = await fetch(`http://127.0.0.1:${server!.port}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Next', email: 'next@example.com', password: 'a-long-test-password' }),
    })
    expect(signup.status).toBe(503)
    expect((await signup.json()).error).toBe('Accounts are unavailable right now. Please contact support.')
    expect((await get('/api/projects', cli.token)).status).toBe(503)
    expect((await get('/api/projects')).status).toBe(401)
    expect(fs.readFileSync(keysFile(), 'utf-8')).toBe(damaged)
    expect(logged.join('\n')).toContain('keys.json) is damaged')
    expect(logged.join('\n')).not.toContain(cli.token)
  })

  it('still requires a key when the server starts with a damaged file', async () => {
    fs.writeFileSync(keysFile(), '{broken')
    await start()
    expect((await get('/api/projects')).status).toBe(401)
  })

  it('keeps a record it cannot use when saving the others', () => {
    generateKey('Good', undefined, root)
    const [good] = loadKeys(root)
    const unusable = { id: 'key-old', name: 'Old', hash: 'cut short', revoked: false }
    fs.writeFileSync(keysFile(), JSON.stringify([good, unusable]))
    saveKeys(loadKeys(root), root)
    expect(JSON.parse(fs.readFileSync(keysFile(), 'utf-8'))).toEqual([good, unusable])
  })
})

describe('server errors', () => {
  it('logs an unexpected error with its request, and tells the caller nothing internal', async () => {
    await start(ADMIN)
    vi.spyOn(DB.prototype, 'getNodes3D').mockImplementation(() => {
      throw new Error('disk went away')
    })
    const res = await get(`/api/graph/3d?token=${ADMIN}`, ADMIN)
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'Internal server error' })
    const line = logged.find((l) => l.includes('disk went away'))!
    expect(line).toContain('GET /api/graph/3d failed')
    expect(line).toContain(res.headers.get('x-request-id')!)
    expect(line).not.toContain(ADMIN)
  })
})

describe('project details', () => {
  it('reports the real branch, last sync and whether the map is current', async () => {
    execFileSync('git', ['init', '-q', '-b', 'feature/checkout'], { cwd: root })
    fs.mkdirSync(path.join(root, 'src'))
    fs.writeFileSync(path.join(root, 'src', 'a.ts'), 'export const a = 1\n')
    await start(ADMIN)
    const details = async () => (await (await get('/api/projects', ADMIN)).json()).activeProject
    expect(await details()).toMatchObject({ status: 'not_synced', branch: 'feature/checkout', lastSync: null })

    const cwd = vi.spyOn(process, 'cwd').mockReturnValue(root)
    const before = Date.now()
    await cmdSync({ 'no-llm': true })
    cwd.mockRestore()
    const synced = await details()
    expect(synced.status).toBe('synchronized')
    expect(Date.parse(synced.lastSync)).toBeGreaterThanOrEqual(before)

    fs.writeFileSync(path.join(root, 'src', 'a.ts'), 'export const a = 2\n')
    expect((await details()).status).toBe('out_of_date')
  })
})
