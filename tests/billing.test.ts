import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import * as os from 'os'
import { BILLING_PLANS } from '../packages/cli/src/billing/types'
import { checkQuota, consumeQuota, upgradeKeyTier, topUpKeyCredits, setPaymentStatus } from '../packages/cli/src/billing/quota'
import { SimulatedBillingProvider } from '../packages/cli/src/billing/provider'
import { generateKey, loadKeys } from '../packages/cli/src/commands/key'
import { saveConfig } from '../packages/cli/src/config'
import { createDefaultDispatcher } from '../packages/cli/src/interface'
import { createEscServer } from '../packages/cli/src/commands/serve'

describe('Esc API Key Payment & Subscription Feature', () => {
  let tmpDir: string

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'esc-billing-test-'))
    fs.mkdirSync(path.join(tmpDir, '.esc'), { recursive: true })
    saveConfig({ projectId: 'test-billing-proj', requireApiKey: false }, tmpDir)
  })

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it('defines valid billing plans with tiered pricing and quotas', () => {
    expect(BILLING_PLANS.free.priceUsd).toBe(0)
    expect(BILLING_PLANS.free.monthlyQuota).toBe(1000)

    expect(BILLING_PLANS.pro.priceUsd).toBe(29)
    expect(BILLING_PLANS.pro.monthlyQuota).toBe(25000)

    expect(BILLING_PLANS.team.priceUsd).toBe(99)
    expect(BILLING_PLANS.team.monthlyQuota).toBe(100000)

    expect(BILLING_PLANS.enterprise.monthlyQuota).toBeGreaterThanOrEqual(1000000)
  })

  it('initializes default billing profile on new generated keys', () => {
    const { key, metadata } = generateKey('Billing Test Key', undefined, tmpDir)
    expect(key.startsWith('esc_live_')).toBe(true)
    expect(metadata.billing).toBeDefined()
    expect(metadata.billing?.tier).toBe('free')
    expect(metadata.billing?.status).toBe('active')
    expect(metadata.billing?.creditsRemaining).toBe(1000)
    expect(metadata.billing?.creditsMonthlyQuota).toBe(1000)
  })

  it('evaluates quota allowance, consumption, and exhaustion guards', () => {
    const { metadata } = generateKey('Quota Test Key', undefined, tmpDir)

    // Allowed initially
    let check = checkQuota(metadata)
    expect(check.allowed).toBe(true)
    expect(check.creditsRemaining).toBe(1000)

    // Consume 100 credits
    const consumed = consumeQuota(metadata.id, 100, tmpDir)
    expect(consumed.success).toBe(true)
    expect(consumed.remaining).toBe(900)

    const reloaded = loadKeys(tmpDir).find((k) => k.id === metadata.id)!
    expect(reloaded.billing?.creditsRemaining).toBe(900)

    // Consume remaining to zero
    consumeQuota(metadata.id, 900, tmpDir)
    const zeroed = loadKeys(tmpDir).find((k) => k.id === metadata.id)!
    expect(zeroed.billing?.creditsRemaining).toBe(0)

    const exhaustedCheck = checkQuota(zeroed)
    expect(exhaustedCheck.allowed).toBe(false)
    expect(exhaustedCheck.reason).toContain('Monthly quota exhausted')
  })

  it('blocks keys with past_due or canceled payment status', () => {
    const { metadata } = generateKey('Status Test Key', undefined, tmpDir)

    setPaymentStatus(metadata.id, 'past_due', tmpDir)
    let reloaded = loadKeys(tmpDir).find((k) => k.id === metadata.id)!
    let check = checkQuota(reloaded)
    expect(check.allowed).toBe(false)
    expect(check.reason).toContain('PAST_DUE')

    setPaymentStatus(metadata.id, 'canceled', tmpDir)
    reloaded = loadKeys(tmpDir).find((k) => k.id === metadata.id)!
    check = checkQuota(reloaded)
    expect(check.allowed).toBe(false)
    expect(check.reason).toContain('canceled')

    setPaymentStatus(metadata.id, 'active', tmpDir)
    reloaded = loadKeys(tmpDir).find((k) => k.id === metadata.id)!
    check = checkQuota(reloaded)
    expect(check.allowed).toBe(true)
  })

  it('upgrades key subscription tier and resets quota', () => {
    const { metadata } = generateKey('Upgrade Test Key', undefined, tmpDir)
    expect(metadata.billing?.tier).toBe('free')

    const upgraded = upgradeKeyTier(
      metadata.id,
      'pro',
      { customerId: 'cus_test_123', subscriptionId: 'sub_test_456' },
      tmpDir
    )
    expect(upgraded).not.toBeNull()
    expect(upgraded?.billing?.tier).toBe('pro')
    expect(upgraded?.billing?.status).toBe('active')
    expect(upgraded?.billing?.creditsRemaining).toBe(25000)
    expect(upgraded?.billing?.creditsMonthlyQuota).toBe(25000)
    expect(upgraded?.billing?.customerId).toBe('cus_test_123')
  })

  it('tops up extra operational credits on an active key', () => {
    const { metadata } = generateKey('Topup Test Key', undefined, tmpDir)
    expect(metadata.billing?.creditsRemaining).toBe(1000)

    const toppedUp = topUpKeyCredits(metadata.id, 5000, tmpDir)
    expect(toppedUp?.billing?.creditsRemaining).toBe(6000)
  })

  it('handles simulated checkout sessions and webhooks', async () => {
    const { metadata } = generateKey('Webhook Test Key', undefined, tmpDir)
    const provider = new SimulatedBillingProvider(tmpDir)

    // Create checkout session
    const session = await provider.createCheckoutSession(metadata.id, 'team')
    expect(session.sessionId.startsWith('cs_sim_')).toBe(true)
    expect(session.checkoutUrl).toContain(session.sessionId)
    expect(session.tier).toBe('team')

    // Fire checkout.session.completed webhook
    const webhookRes = await provider.handleWebhook({
      type: 'checkout.session.completed',
      keyId: metadata.id,
      tier: 'team',
      data: {
        object: {
          client_reference_id: metadata.id,
          customer: 'cus_sim_999',
          subscription: 'sub_sim_888',
        },
      },
    })

    expect(webhookRes.handled).toBe(true)
    const upgradedKey = loadKeys(tmpDir).find((k) => k.id === metadata.id)!
    expect(upgradedKey.billing?.tier).toBe('team')
    expect(upgradedKey.billing?.creditsRemaining).toBe(100000)

    // Top up via provider
    const topupRes = await provider.topUp(metadata.id, 20)
    expect(topupRes.success).toBe(true)
    expect(topupRes.creditsAdded).toBe(20000)
    expect(topupRes.newBalance).toBe(120000)

    // Fire payment_failed webhook
    await provider.handleWebhook({
      type: 'invoice.payment_failed',
      keyId: metadata.id,
    })
    const failedKey = loadKeys(tmpDir).find((k) => k.id === metadata.id)!
    expect(failedKey.billing?.status).toBe('past_due')
  })

  it('enforces billing quota guard in CLI dispatcher', async () => {
    const { key, metadata } = generateKey('Dispatcher Billing Guard Key', undefined, tmpDir)
    saveConfig({ apiKey: key, requireApiKey: true }, tmpDir)

    const dispatcher = createDefaultDispatcher()
    let executed = false
    dispatcher.register({
      name: 'protected-test-cmd',
      category: 'core',
      summary: 'Test command for quota check',
      usage: 'esc protected-test-cmd',
      handler: async () => {
        executed = true
      },
    })

    // Should execute normally with active credits
    await dispatcher.dispatch(['protected-test-cmd'], { projectRoot: tmpDir })
    expect(executed).toBe(true)

    // Key should have 999 credits remaining after consumption
    const afterFirst = loadKeys(tmpDir).find((k) => k.id === metadata.id)!
    expect(afterFirst.billing?.creditsRemaining).toBe(999)

    // Now set status to past_due and verify rejection
    setPaymentStatus(metadata.id, 'past_due', tmpDir)
    const origExit = process.exit
    let exitCode: number | null = null
    process.exit = ((code?: number) => {
      exitCode = code ?? 0
      throw new Error(`process.exit called with ${code}`)
    }) as any

    try {
      await dispatcher.dispatch(['protected-test-cmd'], { projectRoot: tmpDir })
    } catch {
      // Expected process.exit throw
    } finally {
      process.exit = origExit
    }

    expect(exitCode).toBe(1)
  })

  it('serves billing plans, status, and checkout via REST server', async () => {
    const { key, metadata } = generateKey('REST Billing Key', undefined, tmpDir, 'admin')
    upgradeKeyTier(metadata.id, 'pro', {}, tmpDir)

    const handle = await createEscServer({
      projectRoot: tmpDir,
      port: 0,
      host: '127.0.0.1',
    })

    const port = handle.port
    const baseUrl = `http://127.0.0.1:${port}`

    try {
      // 1. GET /api/billing/plans
      const plansRes = await fetch(`${baseUrl}/api/billing/plans`)
      expect(plansRes.status).toBe(200)
      const plansData = await plansRes.json()
      expect(plansData.plans.length).toBeGreaterThanOrEqual(4)

      // 2. GET /api/billing/status
      const statusRes = await fetch(`${baseUrl}/api/billing/status`, {
        headers: { Authorization: `Bearer ${key}` },
      })
      expect(statusRes.status).toBe(200)
      const statusData = await statusRes.json()
      expect(statusData.keyId).toBe(metadata.id)
      expect(statusData.billing.tier).toBe('pro')
      expect(statusData.billing.status).toBe('active')

      // 3. POST /api/billing/checkout
      const checkoutRes = await fetch(`${baseUrl}/api/billing/checkout`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${key}`,
        },
        body: JSON.stringify({ tier: 'team' }),
      })
      expect(checkoutRes.status).toBe(200)
      const checkoutData = await checkoutRes.json()
      expect(checkoutData.tier).toBe('team')
      expect(checkoutData.sessionId).toBeDefined()

      // 4. POST /api/billing/topup
      const topupRes = await fetch(`${baseUrl}/api/billing/topup`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${key}`,
        },
        body: JSON.stringify({ amountUsd: 15 }),
      })
      expect(topupRes.status).toBe(200)
      const topupData = await topupRes.json()
      expect(topupData.success).toBe(true)
      expect(topupData.creditsAdded).toBe(15000)
    } finally {
      await handle.close()
    }
  })
})
