import * as crypto from 'crypto'
import * as net from 'net'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

// Gmail is the only thing replaced: a local server that speaks the same mail protocol.
let port = 0
vi.mock('node:tls', () => ({ connect: () => net.connect(port, '127.0.0.1') }))
const { POST } = await import('../../api/reset-email')

const SITE = 'https://esc.example.com'
const SECRET = 'test-reset-secret'
let gmail: net.Server
let received: string[]
let refuse: string | undefined

beforeEach(async () => {
  received = []
  refuse = undefined
  gmail = net.createServer((socket) => {
    let inMessage = false
    let buffer = ''
    socket.on('error', () => {})
    socket.write('220 ready\r\n')
    socket.on('data', (chunk) => {
      buffer += chunk
      const end = inMessage ? '\r\n.\r\n' : '\r\n'
      if (!buffer.endsWith(end)) return
      const line = buffer.slice(0, -end.length)
      buffer = ''
      received.push(line)
      if (refuse && line.startsWith(refuse)) return void socket.write('535 refused\r\n')
      if (inMessage) {
        inMessage = false
        return void socket.write('250 accepted\r\n')
      }
      if (line.startsWith('EHLO')) return void socket.write('250-hello\r\n250 AUTH PLAIN\r\n')
      if (line.startsWith('AUTH')) return void socket.write('235 ok\r\n')
      if (line === 'DATA') {
        inMessage = true
        return void socket.write('354 go on\r\n')
      }
      socket.write('250 ok\r\n')
    })
  })
  await new Promise<void>((resolve) => gmail.listen(0, '127.0.0.1', resolve))
  port = (gmail.address() as net.AddressInfo).port
  vi.stubEnv('ESC_AUTH_RESET_WEBHOOK_SECRET', SECRET)
  vi.stubEnv('GMAIL_USER', 'sender@example.com')
  vi.stubEnv('GMAIL_APP_PASSWORD', 'abcd efgh ijkl mnop')
})
afterEach(async () => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  await new Promise((resolve) => gmail.close(resolve))
})

const reset = (changes = {}) => ({
  email: 'grace@example.com',
  name: 'Visit http://bad.example',
  resetUrl: `${SITE}/reset-password?token=esc_rst_0a1b2c`,
  expiresAt: new Date(Date.now() + 60_000).toISOString(),
  ...changes,
})
const post = (payload: object, secret = SECRET) => {
  const body = JSON.stringify(payload)
  const signature = crypto.createHmac('sha256', secret).update(body).digest('hex')
  return POST(new Request(`${SITE}/api/reset-email`, { method: 'POST', body, headers: { 'x-esc-signature': signature } }))
}

it('sends the reset link through Gmail to the right person', async () => {
  expect((await post(reset())).status).toBe(200)
  const login = Buffer.from('\0sender@example.com\0abcdefghijklmnop').toString('base64')
  expect(received.slice(0, 5)).toEqual([
    'EHLO esc',
    `AUTH PLAIN ${login}`,
    'MAIL FROM:<sender@example.com>',
    'RCPT TO:<grace@example.com>',
    'DATA',
  ])
  expect(received[5]).toContain(`\r\n${SITE}/reset-password?token=esc_rst_0a1b2c\r\n`)
  // Anyone can type any name at sign-up, so it must not reach another person's inbox.
  expect(received[5]).not.toContain('bad.example')
})

it('refuses requests that Esc did not sign', async () => {
  expect((await post(reset(), 'wrong-secret')).status).toBe(401)
  const unsigned = new Request(`${SITE}/api/reset-email`, { method: 'POST', body: JSON.stringify(reset()) })
  expect((await POST(unsigned)).status).toBe(401)
  expect(received).toEqual([])
})

it.each([
  ['an added recipient', { email: 'grace@example.com>\r\nRCPT TO:<other@example.com' }],
  ['a link to another website', { resetUrl: 'https://bad.example/reset-password?token=esc_rst_0a' }],
  ['text after the link', { resetUrl: `${SITE}/reset-password?token=esc_rst_0a\r\nhello` }],
  ['an expired link', { expiresAt: '2020-01-01T00:00:00Z' }],
  ['no expiry', { expiresAt: undefined }],
])('refuses %s', async (_name, changes) => {
  expect((await post(reset(changes))).status).toBe(400)
  expect(received).toEqual([])
})

it('reports a Gmail refusal without logging the address or password', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  refuse = 'AUTH'
  expect((await post(reset())).status).toBe(502)
  expect(log.mock.calls.flat().join(' ')).toBe('Reset email failed. Gmail refused at: sign in (535)')
})

it('says so when email is not set up', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.stubEnv('GMAIL_APP_PASSWORD', '')
  expect((await post(reset())).status).toBe(503)
})
