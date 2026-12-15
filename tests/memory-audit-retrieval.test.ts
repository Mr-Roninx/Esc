import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { execFileSync } from 'child_process'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { DB, Graph, JsonlStore, Packer, TaskAwareRetriever } from '@esc/dictionary'

function parseToolJson(res: Awaited<ReturnType<Client['callTool']>>) {
  const first = Array.isArray(res.content) ? res.content[0] : undefined
  const text = first && 'text' in first ? String(first.text) : ''
  return JSON.parse(text)
}

describe('Coding Agent Esc Memory Audit & Retrieval', () => {
  let tmpDir: string
  const cliDist = path.resolve(__dirname, '../packages/cli/dist/index.mjs')

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'esc-audit-ret-'))
    fs.mkdirSync(path.join(tmpDir, 'app', 'api', 'payments'), { recursive: true })
    fs.mkdirSync(path.join(tmpDir, 'app', 'checkout'), { recursive: true })
    fs.mkdirSync(path.join(tmpDir, 'src', 'services'), { recursive: true })
    fs.mkdirSync(path.join(tmpDir, 'prisma'), { recursive: true })
    fs.mkdirSync(path.join(tmpDir, 'tests'), { recursive: true })

    fs.writeFileSync(
      path.join(tmpDir, 'prisma', 'schema.prisma'),
      `model Payment {\n  id String @id\n  amount Int\n  status String\n}\n`
    )
    fs.writeFileSync(
      path.join(tmpDir, 'src', 'services', 'paymentService.ts'),
      `const TEST_TOKEN = 'sk-live-secretpaymenttoken123456'\nexport function processPayment(amount: number) {\n  if (amount <= 0) throw new Error('Invalid')\n  return { ok: Boolean(TEST_TOKEN), amount }\n}\n`
    )
    fs.writeFileSync(
      path.join(tmpDir, 'app', 'api', 'payments', 'route.ts'),
      `import { processPayment } from '../../../src/services/paymentService'\nexport async function POST() {\n  return Response.json(processPayment(100))\n}\n`
    )
    fs.writeFileSync(
      path.join(tmpDir, 'app', 'checkout', 'page.tsx'),
      `export default function CheckoutPage() {\n  async function pay() {\n    await fetch('/api/payments', { method: 'POST' })\n  }\n  return <button onClick={pay}>Pay Now</button>\n}\n`
    )
    fs.writeFileSync(
      path.join(tmpDir, 'tests', 'payment.test.ts'),
      `import { processPayment } from '../src/services/paymentService'\ntest('pays', () => expect(processPayment(10).ok).toBe(true))\n`
    )

    runCli(['init', '--yes', '--no-llm'])
    runCli(['scan', '--no-llm'])
    runCli(['sync', '--no-llm'])
    runCli(['decide', 'Payments require idempotency key', '--on', 'datastore:Payment'])
  })

  afterEach(() => {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    } catch {
      // ignore transient Windows locks
    }
  })

  function runCli(args: string[]) {
    return execFileSync(process.execPath, [cliDist, ...args], {
      cwd: tmpDir,
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'pipe'],
    })
  }

  it('supports paged, domain-filtered, budget-aware, and secret-redacted TaskAwareRetriever + Packer retrieval', () => {
    const store = new JsonlStore(tmpDir)
    const db = new DB(path.join(tmpDir, '.esc', 'database.sqlite'))
    try {
      const retriever = new TaskAwareRetriever(tmpDir, store, db)

      // Tight budget pagination & zero overlap with seenIds
      const page1 = retriever.retrieve('Update POST /api/payments endpoint handler', { budget: 700 })
      expect(page1.task_type).toBe('api_change')
      expect(page1.items.length).toBeGreaterThan(0)
      expect(page1.budget.truncated).toBe(true)
      expect(page1.omitted_count).toBeGreaterThan(0)
      expect(page1.freshness.fresh).toBe(page1.items.length)
      expect(page1.freshness.stale).toBe(0)

      const seen = page1.items.map((i) => i.node_id)
      const page2 = retriever.retrieve('Update POST /api/payments endpoint handler', {
        budget: 2500,
        seenIds: seen,
      })
      expect(page2.items.length).toBeGreaterThan(0)
      expect(page2.items.some((i) => seen.includes(i.node_id))).toBe(false)

      // Domain-filtered retrieval
      const dbEnv = retriever.retrieve('Modify Payment database model schema column', {
        budget: 2000,
        domains: ['database'],
      })
      expect(dbEnv.task_type).toBe('database_change')
      expect(dbEnv.scope?.domains).toEqual(['database'])
      expect(dbEnv.items.some((i) => i.node_id === 'datastore:Payment')).toBe(true)

      // Test-work routing
      const testEnv = retriever.retrieve('Run unit test coverage for processPayment', { budget: 2000 })
      expect(testEnv.task_type).toBe('test_work')
      expect(testEnv.next_action).toBe('execute_tests')

      // Packer secret redaction audit
      const card = new Packer(new Graph(), db, tmpDir).packFileCard('src/services/paymentService.ts')
      expect(card.content).not.toContain('sk-live-secretpaymenttoken123456')

      // Stale hash & unverified missing file audit warnings
      fs.writeFileSync(
        path.join(tmpDir, 'src', 'services', 'paymentService.ts'),
        `export function processPayment(amount: number) {\n  if (amount <= 0) throw new Error('Invalid amount')\n  return { ok: true, amount, currency: 'USD' }\n}\n`
      )
      fs.rmSync(path.join(tmpDir, 'app', 'checkout', 'page.tsx'))

      const staleEnv = retriever.retrieve('Fix error in processPayment paymentService', { budget: 2500 })
      expect(staleEnv.freshness.stale).toBe(1)
      expect(staleEnv.warnings?.some((w) => w.includes('stale relative to disk'))).toBe(true)

      const unverifiedEnv = retriever.retrieve('Update CheckoutPage payment button in app/checkout/page.tsx', {
        budget: 2500,
      })
      expect(unverifiedEnv.freshness.unverified).toBeGreaterThanOrEqual(1)
      expect(unverifiedEnv.warnings?.some((w) => w.includes('missing files on disk'))).toBe(true)
    } finally {
      db.close()
    }
  })

  it('audits memory consistency, drift, rules, and authored ledger history across CLI and MCP', async () => {
    expect(runCli(['doctor'])).toContain('All Esc doctor checks passed successfully!')
    expect(runCli(['verify'])).toContain('Errors: 0')
    expect(runCli(['status'])).toContain('Schema Version: v4')
    expect(runCli(['drift'])).toBeTruthy()

    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [cliDist, 'mcp', '--project-root', tmpDir],
      cwd: tmpDir,
    })
    const client = new Client({ name: 'vitest-audit-agent', version: '1.0.0' })
    await client.connect(transport)

    try {
      const rec = parseToolJson(
        await client.callTool({
          name: 'esc_record',
          arguments: { summary: 'Audited payment flow', why: 'Verify integrity and history trail' },
        })
      )
      expect(rec.success).toBe(true)

      const hist = parseToolJson(
        await client.callTool({ name: 'esc_history', arguments: { target: 'payment', limit: 10 } })
      )
      expect(hist.success).toBe(true)
      expect(hist.count).toBeGreaterThanOrEqual(1)

      const drift = parseToolJson(await client.callTool({ name: 'esc_drift_check', arguments: {} }))
      expect(drift.success).toBe(true)
      expect(drift.summary).toBeDefined()

      const rules = parseToolJson(await client.callTool({ name: 'esc_rules_check', arguments: {} }))
      expect(rules.success).toBe(true)
      expect(rules.errorsCount).toBe(0)

      // Introduce disk drift and verify esc_context audits freshness cleanly over MCP
      fs.writeFileSync(
        path.join(tmpDir, 'src', 'services', 'paymentService.ts'),
        'export function processPayment(amount: number) { return { ok: true, amount } }\n'
      )
      const ctx = parseToolJson(
        await client.callTool({ name: 'esc_context', arguments: { task: 'Fix processPayment', budget: 1500 } })
      )
      expect(ctx.envelope.freshness.stale).toBe(1)
      expect(ctx.envelope.warnings.some((w: string) => w.includes('stale'))).toBe(true)
    } finally {
      await client.close()
    }
  })
})
