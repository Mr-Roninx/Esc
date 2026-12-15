import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import * as crypto from 'crypto'
import { BILLING_PLANS } from '../../packages/cli/src/billing/types'
import { RazorpayBillingProvider } from '../../packages/cli/src/billing/razorpay'
import { readBillingAudit } from '../../packages/cli/src/billing/quota'
import { generateKey, loadKeys } from '../../packages/cli/src/commands/key'
import { cmdBilling } from '../../packages/cli/src/commands/billing'
import { cleanup, makeTempProject } from '../helpers'

describe('Razorpay Rs. 49 Initial Launch Special & Payment Gateway Suite', () => {
  let root: string

  beforeEach(() => {
    root = makeTempProject()
  })

  afterEach(() => {
    try {
      cleanup(root)
    } catch {}
  })

  it('configures the standard plan with Rs. 49 pricing and 25,000 monthly operations', () => {
    const standardPlan = BILLING_PLANS.standard
    expect(standardPlan).toBeDefined()
    expect(standardPlan.tier).toBe('standard')
    expect(standardPlan.name).toBe('Standard')
    expect(standardPlan.priceInr).toBe(49)
    expect(standardPlan.currency).toBe('INR')
    expect(standardPlan.monthlyQuota).toBe(25000)
    expect(standardPlan.badge).toContain('POPULAR')
    expect(standardPlan.features.length).toBeGreaterThanOrEqual(4)
  })

  it('creates a Razorpay checkout session with exact 4900 paise calculation', async () => {
    const { metadata } = generateKey('Razorpay Developer', undefined, root)
    const provider = new RazorpayBillingProvider({}, root)

    const session = await provider.createCheckoutSession(metadata.id, 'standard')

    expect(session.provider).toBe('razorpay')
    expect(session.tier).toBe('standard')
    expect(session.amountPaise).toBe(4900) // Rs. 49 = 4900 paise
    expect(session.currency).toBe('INR')
    expect(session.sessionId).toContain('order_rzp_')
    expect(session.checkoutUrl).toContain('amount=49')
  })

  it('verifies Razorpay HMAC-SHA256 signatures with constant-time security', () => {
    const webhookSecret = 'whsec_rzp_test_secret_abc123'
    const provider = new RazorpayBillingProvider({ webhookSecret }, root)

    const rawBody = JSON.stringify({
      entity: 'event',
      account_id: 'acc_12345',
      event: 'payment.captured',
      contains: ['payment'],
    })

    // Compute authentic signature
    const validSignature = crypto
      .createHmac('sha256', webhookSecret)
      .update(rawBody)
      .digest('hex')

    // Valid signature passes
    expect(provider.verifyWebhookSignature(rawBody, validSignature)).toBe(true)

    // Altered payload fails
    const tamperedBody = rawBody + ' '
    expect(provider.verifyWebhookSignature(tamperedBody, validSignature)).toBe(false)

    // Forged signature fails
    const forgedSignature = 'a'.repeat(64)
    expect(provider.verifyWebhookSignature(rawBody, forgedSignature)).toBe(false)
  })

  it('handles Razorpay payment.captured webhook and upgrades key to standard tier', async () => {
    const { metadata } = generateKey('Standard Subscriber', undefined, root)
    const webhookSecret = 'whsec_rzp_live_secret_xyz'
    const provider = new RazorpayBillingProvider({ webhookSecret }, root)

    const webhookPayload = {
      entity: 'event',
      account_id: 'acc_rzp_99',
      event: 'payment.captured',
      id: 'evt_rzp_pay_captured_001',
      payload: {
        payment: {
          entity: {
            id: 'pay_rzp_order_9988',
            amount: 4900,
            currency: 'INR',
            status: 'captured',
            order_id: 'order_rzp_9988',
            customer_id: 'cus_rzp_user_1',
            notes: {
              keyId: metadata.id,
              tier: 'standard',
            },
          },
        },
      },
    }

    const rawBody = JSON.stringify(webhookPayload)
    const signature = crypto
      .createHmac('sha256', webhookSecret)
      .update(rawBody)
      .digest('hex')

    const result = await provider.handleWebhook(webhookPayload, signature, rawBody)
    expect(result.handled).toBe(true)
    expect(result.details?.upgraded).toBe(true)
    expect(result.details?.tier).toBe('standard')
    expect(result.details?.amountInr).toBe(49)

    // Verify key in .esc/keys.json
    const keyAfter = loadKeys(root).find((k) => k.id === metadata.id)!
    expect(keyAfter.billing?.tier).toBe('standard')
    expect(keyAfter.billing?.creditsRemaining).toBe(25000)
    expect(keyAfter.billing?.creditsMonthlyQuota).toBe(25000)
    expect(keyAfter.billing?.paymentProvider).toBe('razorpay')

    // Verify financial audit ledger
    const audits = readBillingAudit(10, root)
    const upgradeAudit = audits.find((a) => a.op === 'upgrade_to_standard' && a.keyId === metadata.id)
    expect(upgradeAudit).toBeDefined()
    expect(upgradeAudit?.remaining).toBe(25000)
  })

  it('rejects duplicate Razorpay webhooks idempotently preventing double-allocation', async () => {
    const { metadata } = generateKey('Idempotency Razorpay', undefined, root)
    const provider = new RazorpayBillingProvider({ webhookSecret: 'test-signing-secret' }, root)

    const payload = {
      event: 'order.paid',
      id: 'evt_rzp_idempotent_test_8877',
      payload: {
        order: {
          entity: {
            id: 'order_rzp_idempotent_8877',
            amount: 4900,
            currency: 'INR',
            status: 'paid',
            notes: {
              keyId: metadata.id,
              tier: 'standard',
            },
          },
        },
      },
    }

    // 1st delivery
    const raw = JSON.stringify(payload)
    const signature = crypto.createHmac('sha256', 'test-signing-secret').update(raw).digest('hex')
    const res1 = await provider.handleWebhook(payload, signature, raw)
    expect(res1.handled).toBe(true)
    expect(res1.details?.idempotentDuplicate).toBeUndefined()

    // 2nd delivery with identical event ID
    const res2 = await provider.handleWebhook(payload, signature, raw)
    expect(res2.handled).toBe(true)
    expect(res2.details?.idempotentDuplicate).toBe(true)

    // Audit log has exactly 1 upgrade
    const audits = readBillingAudit(10, root)
    const upgrades = audits.filter((a) => a.op === 'upgrade_to_standard' && a.keyId === metadata.id)
    expect(upgrades).toHaveLength(1)
  })

  it('renders Rs. 49 Standard and Rs. 149 Pro pricing correctly in CLI billing plans command', async () => {
    let capturedOutput = ''
    const origLog = console.log
    console.log = (...args: any[]) => {
      capturedOutput += args.join(' ') + '\n'
    }

    try {
      await cmdBilling(['plans'], {}, root)
    } finally {
      console.log = origLog
    }

    expect(capturedOutput).toContain('Standard')
    expect(capturedOutput).toContain('₹49/mo')
    expect(capturedOutput).toContain(`${(25000).toLocaleString()} ops`)
    expect(capturedOutput).toContain('Pro')
    expect(capturedOutput).toContain('₹149/mo')
    expect(capturedOutput).toContain(`${(100000).toLocaleString()} ops`)
  })
})
