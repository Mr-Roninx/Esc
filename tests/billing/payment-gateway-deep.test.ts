import { afterEach, beforeEach, describe, expect, it } from 'vitest'


import { BILLING_PLANS } from '../../packages/cli/src/billing/types'
import { checkQuota, consumeQuota, upgradeKeyTier, readBillingAudit } from '../../packages/cli/src/billing/quota'
import {
  SimulatedBillingProvider,
  isWebhookProcessed,
} from '../../packages/cli/src/billing/provider'
import { generateKey, loadKeys, saveKeys } from '../../packages/cli/src/commands/key'
import { cleanup, makeTempProject } from '../helpers'

describe('Payment & Billing Gateway Deep Suite', () => {
  let root: string
  let provider: SimulatedBillingProvider

  beforeEach(() => {
    root = makeTempProject()
    provider = new SimulatedBillingProvider(root)
  })

  afterEach(() => {
    try {
      cleanup(root)
    } catch {}
  })

  it('enforces webhook idempotency preventing duplicate event processing and double crediting', async () => {
    const { key: _key, metadata } = generateKey('Idempotency Key', undefined, root)
    expect(metadata.billing?.tier).toBe('free')

    const webhookPayload = {
      id: 'evt_stripe_idempotent_998877',
      type: 'checkout.session.completed',
      keyId: metadata.id,
      tier: 'pro',
      data: {
        object: {
          client_reference_id: metadata.id,
          customer: 'cus_test_998877',
          subscription: 'sub_test_998877',
          metadata: { tier: 'pro' },
        },
      },
    }

    // First webhook delivery
    const res1 = await provider.handleWebhook(webhookPayload)
    expect(res1.handled).toBe(true)
    expect(res1.details?.idempotentDuplicate).toBeUndefined()
    expect(isWebhookProcessed('evt_stripe_idempotent_998877', root)).toBe(true)

    const keyAfterFirst = loadKeys(root).find((k) => k.id === metadata.id)!
    expect(keyAfterFirst.billing?.tier).toBe('pro')
    expect(keyAfterFirst.billing?.creditsRemaining).toBe(BILLING_PLANS.pro.monthlyQuota)

    // Second (duplicate) webhook delivery
    const res2 = await provider.handleWebhook(webhookPayload)
    expect(res2.handled).toBe(true)
    expect(res2.details?.idempotentDuplicate).toBe(true)

    // Verify audit entries: exactly 1 upgrade event, NOT 2
    const auditLogs = readBillingAudit(20, root)
    const upgradeLogs = auditLogs.filter((a) => a.op === 'upgrade_to_pro' && a.keyId === metadata.id)
    expect(upgradeLogs).toHaveLength(1)
  })

  it('prevents double-spending under concurrent credit race conditions', async () => {
    const { key: _key, metadata } = generateKey('Concurrency Key', undefined, root)
    const keys = loadKeys(root)
    const target = keys.find((k) => k.id === metadata.id)!
    target.billing!.creditsRemaining = 10 // only 10 credits remaining
    saveKeys(keys, root)

    const CONCURRENT_REQUESTS = 25
    const results: Array<{ success: boolean; remaining: number }> = []

    // Fire 25 concurrent calls to consume 1 credit each
    await Promise.all(
      Array.from({ length: CONCURRENT_REQUESTS }, async () => {
        const res = consumeQuota(metadata.id, 1, root, 'concurrent_test_op')
        results.push(res)
      })
    )

    const successCount = results.filter((r) => r.success).length
    const failCount = results.filter((r) => !r.success).length

    // Exactly 10 succeed, 15 fail
    expect(successCount).toBe(10)
    expect(failCount).toBe(15)

    // Final balance must be exactly 0, never negative
    const finalKey = loadKeys(root).find((k) => k.id === metadata.id)!
    expect(finalKey.billing?.creditsRemaining).toBe(0)
  })

  it('handles subscription tier progression and calculates dynamic quota adjustments', () => {
    const { key: _key, metadata } = generateKey('Tier Progression Key', undefined, root)

    // Free -> Pro
    upgradeKeyTier(metadata.id, 'pro', { customerId: 'cus_pro_1' }, root)
    let keyMeta = loadKeys(root).find((k) => k.id === metadata.id)!
    expect(keyMeta.billing?.tier).toBe('pro')
    expect(keyMeta.billing?.creditsRemaining).toBe(25000)
    expect(keyMeta.billing?.creditsMonthlyQuota).toBe(25000)

    // Pro -> Team
    upgradeKeyTier(metadata.id, 'team', { customerId: 'cus_team_1' }, root)
    keyMeta = loadKeys(root).find((k) => k.id === metadata.id)!
    expect(keyMeta.billing?.tier).toBe('team')
    expect(keyMeta.billing?.creditsRemaining).toBe(100000)

    // Team -> Enterprise
    upgradeKeyTier(metadata.id, 'enterprise', { customerId: 'cus_enterprise_1' }, root)
    keyMeta = loadKeys(root).find((k) => k.id === metadata.id)!
    expect(keyMeta.billing?.tier).toBe('enterprise')
    expect(keyMeta.billing?.creditsRemaining).toBeGreaterThanOrEqual(1000000)
  })

  it('enforces past-due delinquency restrictions and gates mutating execution', async () => {
    const { key: _key, metadata } = generateKey('Delinquent Key', undefined, root)
    expect(checkQuota(metadata, root).allowed).toBe(true)

    // Simulate failed renewal webhook
    await provider.handleWebhook({
      id: 'evt_failed_payment_001',
      type: 'invoice.payment_failed',
      keyId: metadata.id,
    })

    const keyDelinquent = loadKeys(root).find((k) => k.id === metadata.id)!
    expect(keyDelinquent.billing?.status).toBe('past_due')

    // checkQuota must deny access
    const quotaCheck = checkQuota(keyDelinquent, root)
    expect(quotaCheck.allowed).toBe(false)
    expect(quotaCheck.reason).toContain('PAST_DUE')

    // Simulate successful payment webhook
    await provider.handleWebhook({
      id: 'evt_recovered_payment_001',
      type: 'invoice.payment_succeeded',
      keyId: metadata.id,
    })

    const keyRecovered = loadKeys(root).find((k) => k.id === metadata.id)!
    expect(keyRecovered.billing?.status).toBe('active')
    expect(checkQuota(keyRecovered, root).allowed).toBe(true)
  })

  it('executes micro-transaction credit top-ups with immutable audit trail', async () => {
    const { key: _key, metadata } = generateKey('TopUp Key', undefined, root)
    const initialCredits = metadata.billing?.creditsRemaining || 1000

    // Top up $25 USD (yielding 25,000 extra operational credits)
    const topUpResult = await provider.topUp(metadata.id, 25)
    expect(topUpResult.success).toBe(true)
    expect(topUpResult.creditsAdded).toBe(25000)
    expect(topUpResult.newBalance).toBe(initialCredits + 25000)

    // Audit trail verification
    const audits = readBillingAudit(10, root)
    const topUpAudit = audits.find((a) => a.op === 'topup_credits' && a.keyId === metadata.id)
    expect(topUpAudit).toBeDefined()
    expect(topUpAudit?.remaining).toBe(initialCredits + 25000)
  })
})
