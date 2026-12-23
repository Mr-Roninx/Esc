import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearAuthLockoutsForTest, issuePasswordResetForCli } from '../../packages/cli/src/auth/users'
import { createEscServer, type ServeHandle } from '../../packages/cli/src/commands/serve'
import { cleanup, makeTempProject } from '../helpers'

const EMAIL = 'owner@example.com'
const PASSWORD = 'the-right-password'
const OWNER = '203.0.113.1'
const STRANGER = '198.51.100.7'

let root: string
let server: ServeHandle

beforeEach(async () => {
  vi.stubEnv('ESC_TRUST_PROXY', '1') // So each request can come from its own address
  root = makeTempProject()
  server = await createEscServer({ port: 0, projectRoot: root })
})
afterEach(async () => {
  clearAuthLockoutsForTest()
  vi.unstubAllEnvs()
  await server.close()
  cleanup(root)
})

interface From { address?: string; cookie?: string; token?: string }
const send = (route: string, body: unknown, { address = OWNER, cookie, token }: From = {}) =>
  fetch(`http://127.0.0.1:${server.port}/api/auth/${route}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Forwarded-For': address,
      ...(cookie && { Cookie: cookie }),
      ...(token && { Authorization: `Bearer ${token}` }),
    },
    body: JSON.stringify(body),
  })
const cookieOf = (res: Response) => res.headers.get('set-cookie')?.split(';')[0]
const signUp = (email = EMAIL) => send('signup', { name: 'Owner', email, password: PASSWORD })
const signIn = async (password: string, from?: From, email = EMAIL) => (await send('login', { email, password }, from)).status
async function guess(times: number, from: From) {
  for (let i = 0; i < times; i++) expect(await signIn(`wrong-${i}`, from)).toBe(401)
}

describe('sign-in lockout', () => {
  it('does not let a stranger lock the owner out of a browser they have used', async () => {
    const cookie = cookieOf(await signUp())
    await guess(5, { address: STRANGER })
    expect(await signIn(PASSWORD, { cookie })).toBe(200)
    // Even from the same office or home address as the stranger
    expect(await signIn(PASSWORD, { cookie, address: STRANGER })).toBe(200)
  })

  it('keeps the stranger locked out, also from other addresses and after the owner signs in', async () => {
    const cookie = cookieOf(await signUp())
    await guess(5, { address: STRANGER })
    expect(await signIn(PASSWORD, { cookie })).toBe(200)
    expect(await signIn(PASSWORD, { address: STRANGER })).toBe(429)
    expect(await signIn(PASSWORD, { address: '198.51.100.8' })).toBe(429)
  })

  it('still limits guesses from a browser that is known', async () => {
    const cookie = cookieOf(await signUp())
    await guess(5, { cookie })
    expect(await signIn(PASSWORD, { cookie })).toBe(429)
  })

  it('ignores a cookie that is made up, changed or from another account', async () => {
    const cookie = cookieOf(await signUp())!
    const other = cookieOf(await signUp('other@example.com'))
    await guess(5, { address: STRANGER })
    for (const bad of ['esc_device=x', 'esc_device=a.9999999999999.b', cookie.replace(/=\w/, '=_'), `${cookie}0`, other]) {
      expect(await signIn(PASSWORD, { cookie: bad }), bad).toBe(429)
    }
  })

  it('stops knowing a browser once the password changes, except the one that changed it', async () => {
    const first = await signUp()
    const old = cookieOf(first)
    const { token } = await first.json()
    const change = await send('change-password', { currentPassword: PASSWORD, newPassword: 'a-newer-password' }, { token })
    expect(change.status).toBe(200)
    await guess(5, { address: STRANGER })
    expect(await signIn('a-newer-password', { cookie: old })).toBe(429)
    expect(await signIn('a-newer-password', { cookie: cookieOf(change) })).toBe(200)
  })

  it('lets the owner back in with a password reset link, on any browser', async () => {
    await signUp()
    await guess(5, { address: STRANGER })
    expect(await signIn(PASSWORD)).toBe(429)
    const { token } = issuePasswordResetForCli(EMAIL, undefined, root)
    const reset = await send('reset-password', { token, newPassword: 'a-newer-password' })
    expect(reset.status).toBe(200)
    expect(await signIn('a-newer-password')).toBe(200)
    expect(await signIn('a-newer-password', { address: STRANGER })).toBe(429)
  })

  it('keeps the cookie away from scripts and other sites, and through signing out', async () => {
    const local = (await signUp()).headers.get('set-cookie')
    expect(local).toMatch(/^esc_device=[\w.-]+; Path=\/api\/auth; Max-Age=\d+; HttpOnly; SameSite=Strict$/)
    vi.stubEnv('ESC_PUBLIC_ORIGIN', 'https://esc.example.com')
    const live = await send('login', { email: EMAIL, password: PASSWORD })
    expect(live.headers.get('set-cookie')).toMatch(/; Secure$/)
    const out = await send('logout', {}, { token: (await live.json()).token })
    expect(out.headers.get('clear-site-data')).toBe('"storage", "cache"')
  })
})
