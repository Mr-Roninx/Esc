import * as crypto from 'crypto'
import * as fs from 'fs'
import * as path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { authenticateUserSession, loginUser, signupUser } from '../../packages/cli/src/auth/users'
import { checkQuota, readBillingAudit } from '../../packages/cli/src/billing/quota'
import { RazorpayBillingProvider } from '../../packages/cli/src/billing/razorpay'
import type { BillingInfo } from '../../packages/cli/src/billing/types'
import { generateKey, loadKeys, saveKeys } from '../../packages/cli/src/commands/key'
import { cleanup, makeTempProject } from '../helpers'

let root: string
beforeEach(() => {
  root = makeTempProject()
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  cleanup(root)
})

describe('Razorpay settlement', () => {
  // Razorpay sends no id in the body: its event id is only in a header
  const send = (event: string, keyId: string, paymentId: string, orderId?: string) => {
    const notes = { keyId, tier: 'standard' }
    const raw = JSON.stringify({
      entity: 'event',
      event,
      payload: {
        payment: { entity: { id: paymentId, order_id: orderId, amount: 4900, currency: 'INR', notes } },
      },
    })
    const signature = crypto.createHmac('sha256', 'test-secret').update(raw).digest('hex')
    return new RazorpayBillingProvider({ webhookSecret: 'test-secret' }, root).handleWebhook(undefined, signature, raw)
  }
  const billing = () => loadKeys(root)[0].billing!
  const setBilling = (change: Partial<BillingInfo>) => {
    const keys = loadKeys(root)
    keys[0].billing = { ...keys[0].billing!, ...change }
    saveKeys(keys, root)
  }
  const past = () => new Date(Date.now() - 1000).toISOString()

  it.each(['payment.failed', 'payment.authorized', 'payment_link.paid'])(
    'upgrades on payment.captured after %s for the same payment',
    async (earlier) => {
      const { metadata } = generateKey('k', undefined, root)
      await send(earlier, metadata.id, 'pay_1')
      await send('payment.captured', metadata.id, 'pay_1')
      expect(billing()).toMatchObject({ tier: 'standard', status: 'active', creditsRemaining: 25000 })
    },
  )

  it('credits one payment once across captured, order.paid and redelivery', async () => {
    const { metadata } = generateKey('k', undefined, root)
    await send('payment.captured', metadata.id, 'pay_1', 'order_1')
    setBilling({ creditsRemaining: 10 })
    const results = [
      await send('order.paid', metadata.id, 'pay_1', 'order_1'),
      await send('payment.captured', metadata.id, 'pay_1', 'order_1'),
    ]
    expect(results.every((r) => r.details?.idempotentDuplicate)).toBe(true)
    expect(billing().creditsRemaining).toBe(10)
    expect(readBillingAudit(20, root).filter((a) => a.op === 'upgrade_to_standard')).toHaveLength(1)
  })

  it.each([
    ['free', 'simulated'],
    ['standard', 'razorpay'],
  ] as const)('accepts a payment after a %s period has ended', async (tier, paymentProvider) => {
    const { metadata } = generateKey('k', undefined, root)
    setBilling({ tier, paymentProvider, currentPeriodEnd: past() })
    await send('payment.captured', metadata.id, 'pay_1')
    expect(billing()).toMatchObject({ tier: 'standard', status: 'active' })
    expect(Date.parse(billing().currentPeriodEnd!)).toBeGreaterThan(Date.now())
  })

  it('does not overwrite a settled payment from an outdated copy of the key', async () => {
    const { metadata } = generateKey('k', undefined, root)
    setBilling({ tier: 'standard', paymentProvider: 'razorpay', currentPeriodEnd: past() })
    const outdated = loadKeys(root)[0]
    await send('payment.captured', metadata.id, 'pay_1')
    expect(checkQuota(outdated, root).allowed).toBe(true)
    expect(billing().status).toBe('active')
  })

  it('keeps access after a failed payment unless a paid period has ended', async () => {
    const { metadata } = generateKey('k', undefined, root)
    await send('payment.failed', metadata.id, 'pay_1')
    expect(checkQuota(loadKeys(root)[0], root).allowed).toBe(true)

    setBilling({ tier: 'standard', paymentProvider: 'razorpay' })
    await send('payment.failed', metadata.id, 'pay_2')
    expect(billing().status).toBe('active')

    setBilling({ currentPeriodEnd: past() })
    await send('payment.failed', metadata.id, 'pay_3')
    expect(billing().status).toBe('past_due')
  })
})

describe('Accounts', () => {
  const account = (name: string) => ({ name, email: `${name}@example.com`, password: 'password-1' })

  it('refuses to work on a damaged account file instead of replacing it', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { sessionToken } = signupUser(account('first'), root)
    const file = path.join(root, '.esc/users.json')
    const damaged = fs.readFileSync(file, 'utf-8').slice(0, -3)
    fs.writeFileSync(file, damaged)

    const unavailable = expect.objectContaining({ statusCode: 503 })
    expect(() => signupUser(account('second'), root)).toThrow(unavailable)
    expect(() => loginUser(account('first'), root)).toThrow(unavailable)
    expect(() => authenticateUserSession(sessionToken, root)).toThrow(unavailable)
    expect(fs.readFileSync(file, 'utf-8')).toBe(damaged)
  })

  it('closes sign-up with ESC_ALLOW_SIGNUP=false but keeps sign-in working', () => {
    signupUser(account('first'), root)
    vi.stubEnv('ESC_ALLOW_SIGNUP', 'false')
    expect(() => signupUser(account('second'), root)).toThrow(expect.objectContaining({ statusCode: 403 }))
    expect(loginUser(account('first'), root).user.email).toBe('first@example.com')
  })
})
