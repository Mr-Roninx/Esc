import { createHmac, timingSafeEqual } from 'node:crypto'
import * as tls from 'node:tls'

// Runs on Vercel. The Esc server asks it to send reset emails, because Render's free servers
// can't reach Gmail's email ports.

const MAX_BODY = 4096
const TIME_LIMIT_MS = 8000

const answer = (status: number, message: string) => Response.json({ message }, { status })

function isSigned(body: string, signature: string, secret: string): boolean {
  const expected = createHmac('sha256', secret).update(body).digest()
  const given = Buffer.from(signature, 'hex')
  return given.length === expected.length && timingSafeEqual(given, expected)
}

/** Returns the email and link to send, or null if this isn't a current reset link for this website. */
function readRequest(body: string, origin: string): { email: string; resetUrl: string } | null {
  try {
    const { email, resetUrl, expiresAt } = JSON.parse(body)
    // No spaces, line breaks or brackets: they could add extra commands or recipients.
    if (typeof email !== 'string' || !/^[^\s<>@,;:"]+@[^\s<>@,;:"]+$/.test(email)) return null
    if (typeof resetUrl !== 'string' || !resetUrl.startsWith(`${origin}/reset-password?token=`)) return null
    if (!/^esc_rst_[0-9a-f]+$/.test(resetUrl.split('?token=')[1])) return null
    return Date.parse(expiresAt) > Date.now() ? { email, resetUrl } : null
  } catch {
    return null
  }
}

/** Sends one message through Gmail. Errors name the step and Gmail's code, never the address or password. */
function sendWithGmail(user: string, password: string, to: string, message: string): Promise<void> {
  const login = Buffer.from(`\0${user}\0${password}`).toString('base64')
  const steps = [
    { name: 'connect', expect: '220', next: 'EHLO esc' },
    { name: 'hello', expect: '250', next: `AUTH PLAIN ${login}` },
    { name: 'sign in', expect: '235', next: `MAIL FROM:<${user}>` },
    { name: 'sender', expect: '250', next: `RCPT TO:<${to}>` },
    { name: 'recipient', expect: '250', next: 'DATA' },
    { name: 'start message', expect: '354', next: `${message}\r\n.` },
    { name: 'send', expect: '250', next: 'QUIT' },
  ]
  return new Promise((resolve, reject) => {
    const socket = tls.connect({ host: 'smtp.gmail.com', port: 465, servername: 'smtp.gmail.com' })
    let step = 0
    let reply = ''
    const finish = (error?: Error) => {
      clearTimeout(timer)
      if (error) {
        socket.destroy()
        reject(error)
      } else {
        socket.end()
        resolve()
      }
    }
    const timer = setTimeout(() => finish(new Error(`Gmail timed out at: ${steps[step].name}`)), TIME_LIMIT_MS)
    socket.setEncoding('utf8')
    socket.on('error', (error: NodeJS.ErrnoException) => finish(new Error(`Gmail connection failed: ${error.code}`)))
    socket.on('close', () => finish(new Error('Gmail closed the connection')))
    socket.on('data', (chunk) => {
      reply += chunk
      // "250-" means more lines follow, "250 " is the last one.
      const code = reply.match(/^(\d{3}) .*\r\n$/m)?.[1]
      if (!code || step >= steps.length) return
      reply = ''
      const { name, expect, next } = steps[step]
      if (code !== expect) return finish(new Error(`Gmail refused at: ${name} (${code})`))
      socket.write(`${next}\r\n`)
      step += 1
      if (step === steps.length) finish()
    })
  })
}

export async function POST(request: Request): Promise<Response> {
  const secret = process.env.ESC_AUTH_RESET_WEBHOOK_SECRET?.trim()
  const user = process.env.GMAIL_USER?.trim()
  // Google shows app passwords in four groups with spaces between them.
  const password = process.env.GMAIL_APP_PASSWORD?.replace(/\s/g, '')
  if (!secret || !user || !password) {
    console.error('Reset email is not set up: ESC_AUTH_RESET_WEBHOOK_SECRET, GMAIL_USER or GMAIL_APP_PASSWORD is missing')
    return answer(503, 'Email is not set up.')
  }

  const body = await request.text()
  if (body.length > MAX_BODY || !isSigned(body, request.headers.get('x-esc-signature') ?? '', secret)) {
    return answer(401, 'Not allowed.')
  }
  const reset = readRequest(body, new URL(request.url).origin)
  if (!reset) return answer(400, 'This is not a valid reset request.')

  const message = [
    `From: Esc <${user}>`,
    `To: <${reset.email}>`,
    'Subject: Reset your Esc password',
    `Date: ${new Date().toUTCString().replace('GMT', '+0000')}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    '',
    'Choose a new password for your Esc account:',
    '',
    reset.resetUrl,
    '',
    'The link works once, for 15 minutes.',
    "Didn't ask for this? Ignore this email. Your password stays the same.",
  ].join('\r\n')

  try {
    await sendWithGmail(user, password, reset.email, message)
    return answer(200, 'Sent.')
  } catch (error) {
    console.error('Reset email failed.', (error as Error).message)
    return answer(502, 'The email was not sent.')
  }
}
