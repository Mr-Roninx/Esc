import * as fs from 'fs'
import * as path from 'path'
import { createHmac } from 'crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { redactor, SecurityAuthorizer } from '../../packages/dictionary/src'
import { createEscServer, type ServeHandle } from '../../packages/cli/src/commands/serve'
import { createMcpServer } from '../../packages/cli/src/mcp'
import { generateKey, loadKeys } from '../../packages/cli/src/commands/key'
import { BILLING_PLANS } from '../../packages/cli/src/billing/types'
import { RazorpayBillingProvider } from '../../packages/cli/src/billing/razorpay'
import { StripeBillingProvider } from '../../packages/cli/src/billing/provider'
import { topUpKeyCredits, upgradeKeyTier } from '../../packages/cli/src/billing/quota'
import { cleanup, makeTempProject, seedProject } from '../helpers'

describe('Phase 0 Hardening Regressions', () => {
  let root: string | undefined
  let server: ServeHandle | undefined

  afterEach(async () => {
    vi.unstubAllEnvs()
    await server?.close()
    server = undefined
    if (root) cleanup(root)
    root = undefined
  })

  it('redacts multiple secrets, connection strings, private keys, and .env assignments', () => {
    const sample = [
      'api_key="my_secret_value_12345" and second api_key=another_secret_67890',
      'DATABASE_URL=postgres://admin:superpass@db.internal:5432/prod',
      'JWT=eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.sig123456',
      '-----BEGIN RSA PRIVATE KEY-----\nMIIEpAIBAAKCAQEA\n-----END RSA PRIVATE KEY-----',
      'STRIPE_SECRET_KEY="sk-live-abcdefghijklmnopqrstuvwxyz"',
    ].join('\n')

    const redacted = redactor.redact(sample)
    expect(redacted).not.toContain('my_secret_value_12345')
    expect(redacted).not.toContain('another_secret_67890')
    expect(redacted).not.toContain('superpass')
    expect(redacted).not.toContain('eyJhbGciOiJIUzI1NiJ9')
    expect(redacted).not.toContain('MIIEpAIBAAKCAQEA')
    expect(redacted).not.toContain('sk-live-abcdefghijklmnopqrstuvwxyz')
  })

  it('prevents prefix-sibling path traversal in SecurityAuthorizer.assertPathContained', () => {
    root = makeTempProject()
    const siblingDir = `${root}-secrets`
    fs.mkdirSync(siblingDir, { recursive: true })
    try {
      const siblingName = path.basename(siblingDir)
      expect(() =>
        SecurityAuthorizer.assertPathContained(root!, path.join('..', siblingName, 'leak.txt'))
      ).toThrow(/SECURITY_VIOLATION/)
    } finally {
      fs.rmSync(siblingDir, { recursive: true, force: true })
    }
  })

  it('blocks path traversal in esc_task_done and uses Windows-safe filenames in esc_task_start & esc_decide', async () => {
    root = makeTempProject()
    seedProject(root)
    const mcp = createMcpServer({ projectRoot: root, allowWrite: true })
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    await mcp.connect(serverTransport)
    const client = new Client({ name: 'phase0-test', version: '1.0.0' })
    await client.connect(clientTransport)

    try {
      const started = await client.callTool({
        name: 'esc_task_start',
        arguments: { request: 'Verify safe filenames' },
      })
      expect(started.isError).not.toBe(true)

      const decided = await client.callTool({
        name: 'esc_decide',
        arguments: { decision: 'Use safe filenames', rationale: 'Windows NTFS forbids :' },
      })
      expect(decided.isError).not.toBe(true)

      const traversal = await client.callTool({
        name: 'esc_task_done',
        arguments: { id: '../config', summary: 'overwrite attempt' },
      })
      expect(traversal.isError).toBe(true)
    } finally {
      await client.close()
      await mcp.close()
    }
  })

  it('permits audited read-only MCP tools in allowWrite=false while blocking mutations', async () => {
    root = makeTempProject()
    seedProject(root)
    const mcp = createMcpServer({ projectRoot: root, allowWrite: false })
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    await mcp.connect(serverTransport)
    const client = new Client({ name: 'phase0-ro-test', version: '1.0.0' })
    await client.connect(clientTransport)

    try {
      const ctx = await client.callTool({ name: 'esc_context', arguments: { task: 'users' } })
      expect(ctx.isError).not.toBe(true)

      const taskStart = await client.callTool({ name: 'esc_task_start', arguments: { request: 'blocked' } })
      expect(taskStart.isError).toBe(true)
    } finally {
      await client.close()
      await mcp.close()
    }
  })

  it('rejects open redirects, negative topups, Razorpay tier price bypass, and preserves top-up credits on upgrade', async () => {
    root = makeTempProject()
    const admin = generateKey('admin', undefined, root, 'admin')

    // All paid plans must define explicit priceInr
    expect(BILLING_PLANS.pro.priceInr).toBeGreaterThan(49)
    expect(BILLING_PLANS.team.priceInr).toBeGreaterThan(BILLING_PLANS.pro.priceInr!)
    expect(BILLING_PLANS.enterprise.priceInr).toBeGreaterThan(BILLING_PLANS.team.priceInr!)

    // Razorpay topUp rejects non-positive amounts and refuses live local credit minting
    const rzpSim = new RazorpayBillingProvider({}, root)
    expect((await rzpSim.topUp(admin.metadata.id, -100)).success).toBe(false)
    const rzpLive = new RazorpayBillingProvider({ keyId: 'rzp_test_1', keySecret: 'secret_1' }, root)
    await expect(rzpLive.topUp(admin.metadata.id, 100)).rejects.toThrow(/verified payment workflow/)

    // Stripe live topUp refuses free local minting and webhook rejects Razorpay-only events
    const stripeLive = new StripeBillingProvider('sk_test_1', 'whsec_test_1', root)
    await expect(stripeLive.topUp(admin.metadata.id, 50)).rejects.toThrow(/verified payment workflow/)
    const rawRzpPayload = JSON.stringify({ event: 'order.paid', keyId: admin.metadata.id, tier: 'enterprise' })
    const ts = Math.floor(Date.now() / 1000)
    const sig = `t=${ts},v1=${createHmac('sha256', 'whsec_test_1').update(`${ts}.${rawRzpPayload}`).digest('hex')}`
    expect((await stripeLive.handleWebhook(undefined, sig, rawRzpPayload)).handled).toBe(false)

    // Top-up credits above base quota are preserved on upgrade
    topUpKeyCredits(admin.metadata.id, 5000, root)
    upgradeKeyTier(admin.metadata.id, 'pro', {}, root)
    const afterUpgrade = loadKeys(root).find((k) => k.id === admin.metadata.id)!
    expect(afterUpgrade.billing?.creditsRemaining).toBe(BILLING_PLANS.pro.monthlyQuota + 5000)

    // HTTP redirect URL validation + malformed flowId + invalid expiresInDays
    server = await createEscServer({ projectRoot: root, port: 0, allowWrite: true })
    const base = `http://127.0.0.1:${server.port}`
    const headers = { Authorization: `Bearer ${admin.key}`, 'Content-Type': 'application/json' }

    const evilRedirect = await fetch(`${base}/api/billing/checkout`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ tier: 'pro', successUrl: 'https://evil.example/steal' }),
    })
    expect(evilRedirect.status).toBe(400)

    const badFlow = await fetch(`${base}/api/flows/%E0%A4%A`, { headers })
    expect(badFlow.status).toBe(400)

    const badDays = await fetch(`${base}/api/keys/generate`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ expiresInDays: -5 }),
    })
    expect(badDays.status).toBe(400)
  })
})
