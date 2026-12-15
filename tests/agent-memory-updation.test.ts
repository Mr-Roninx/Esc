import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { execFileSync } from 'child_process'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { AgentBridge, GraphTransactionService, JsonlStore, SyncOrchestrator } from '@esc/dictionary'

function parseToolJson(res: Awaited<ReturnType<Client['callTool']>>) {
  const first = Array.isArray(res.content) ? res.content[0] : undefined
  const text = first && 'text' in first ? String(first.text) : ''
  try {
    return JSON.parse(text)
  } catch {
    return { raw: text, isError: Boolean(res.isError) }
  }
}

describe('AI Agents Memory Updation Flow (Reconcile, AgentBridge, Claims & Repair)', () => {
  let tmpDir: string
  const cliDist = path.resolve(__dirname, '../packages/cli/dist/index.mjs')

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'esc-mem-upd-'))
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

  it('reconciles modified and added files incrementally with default root scope and executes MCP AgentBridge + repair flow', async () => {
    fs.mkdirSync(path.join(tmpDir, 'src'), { recursive: true })
    fs.writeFileSync(path.join(tmpDir, 'src', 'billing.ts'), 'export function charge(n: number) { return n * 100 }\n')

    runCli(['init', '--yes', '--no-llm'])
    runCli(['scan', '--no-llm'])
    runCli(['sync', '--no-llm'])

    const tx = new GraphTransactionService(tmpDir)
    expect(tx.getCurrentRevision()).toBe(1)

    // Modify existing file & add a new file on disk
    fs.writeFileSync(path.join(tmpDir, 'src', 'billing.ts'), 'export function charge(n: number) { return Math.max(0, n) * 100 }\n')
    fs.writeFileSync(path.join(tmpDir, 'src', 'refund.ts'), 'export function refund(id: string) { return { id, refunded: true } }\n')

    const orchestrator = new SyncOrchestrator({ projectRoot: tmpDir, transactionService: tx })
    const rec = await orchestrator.reconcile({ force: true })
    expect(rec.reconciled).toBe(true)
    expect(rec.revision).toBe(2)
    expect(tx.getCurrentRevision()).toBe(2)

    const storeAfterRec = new JsonlStore(tmpDir)
    expect(storeAfterRec.getNode('file:src/refund.ts')).toBeDefined()
    expect(orchestrator.getStatus().sourceFingerprint).toBe(rec.fingerprint)

    // Queue semantic assessment for agent consumption
    const bridge = new AgentBridge({ projectRoot: tmpDir, transactionService: tx })
    const queued = bridge.queueRequest({
      changeSetId: 'cs-refund-1',
      source: { path: 'src/refund.ts', fileHash: rec.fingerprint, mtimeMs: Date.now(), sizeBytes: 75 },
      taskId: 'task-refund',
      reason: 'checkpoint',
      diffSummary: 'Added idempotent refund() helper in src/refund.ts',
      evidenceRefs: ['file:src/refund.ts'],
    })

    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [cliDist, 'mcp', '--project-root', tmpDir],
      cwd: tmpDir,
    })
    const client = new Client({ name: 'vitest-mem-updater', version: '1.0.0' })
    await client.connect(transport)

    try {
      const attach = parseToolJson(
        await client.callTool({
          name: 'esc_agent_attach',
          arguments: {
            agentId: 'agent:semantic-updater',
            repoId: 'repo-esc',
            worktreeId: 'wt-1',
            taskId: 'task-refund',
            capabilities: ['assessment.pull', 'assessment.submit', 'task.hooks'],
          },
        })
      )
      expect(attach.success).toBe(true)

      const pendingBefore = parseToolJson(await client.callTool({ name: 'esc_sync_pending', arguments: {} }))
      expect(pendingBefore.count).toBe(1)

      const pulled = parseToolJson(
        await client.callTool({
          name: 'esc_sync_pull_assessment',
          arguments: { sessionId: attach.session.sessionId, limit: 5 },
        })
      )
      expect(pulled.count).toBe(1)

      const payloadArgs = {
        requestId: queued.requestId,
        changeSetId: 'cs-refund-1',
        agentSessionId: attach.session.sessionId,
        sourceFingerprint: rec.fingerprint,
        operationId: 'op-mem-upd-1',
        behaviorSummary: 'Adds refund() memory ledger entry with idempotent refund flag.',
        intent: 'Support safe billing reversals',
        proposedDecisions: ['Always log refund reversals in immutable ledger'],
        reportedTestCommands: ['npx vitest run tests/billing/razorpay-launch.test.ts'],
      }
      const submitted = parseToolJson(await client.callTool({ name: 'esc_sync_submit_assessment', arguments: payloadArgs }))
      expect(submitted.status).toBe('recorded')
      expect(submitted.graph_revision).toBe(3)
      expect(submitted.recorded_claim_ids.length).toBe(4)

      // Exact replay with same operationId + payload must be idempotent
      const replay = parseToolJson(await client.callTool({ name: 'esc_sync_submit_assessment', arguments: payloadArgs }))
      expect(replay.status).toBe('recorded')
      expect(replay.graph_revision).toBe(3)

      // Reusing operationId with altered payload must reject with IDEMPOTENCY_MISMATCH
      const mismatch = parseToolJson(
        await client.callTool({
          name: 'esc_sync_submit_assessment',
          arguments: { ...payloadArgs, behaviorSummary: 'Conflicting payload mutation' },
        })
      )
      expect(mismatch.isError).toBe(true)
      expect(mismatch.raw).toContain('IDEMPOTENCY_MISMATCH')

      const pendingAfter = parseToolJson(await client.callTool({ name: 'esc_sync_pending', arguments: {} }))
      expect(pendingAfter.count).toBe(0)

      // Submitted claims are searchable via both MCP esc_query and CLI esc query
      const mcpQuery = parseToolJson(
        await client.callTool({ name: 'esc_query', arguments: { text: 'reversal idempotent ledger' } })
      )
      expect(mcpQuery.results.some((r: { kind: string }) => r.kind === 'claim')).toBe(true)

      const cliQueryOut = runCli(['query', 'reversal idempotent'])
      expect(cliQueryOut).toContain('(claim):')

      // Modifying file without sync triggers stale_card detection & self-healing repair
      fs.writeFileSync(path.join(tmpDir, 'src', 'refund.ts'), 'export function refund(id: string) { return { id, refunded: false } }\n')
      const repairDry = parseToolJson(await client.callTool({ name: 'esc_repair', arguments: { dryRun: true } }))
      expect(repairDry.report.totalIssues).toBeGreaterThanOrEqual(1)

      const repairFix = parseToolJson(await client.callTool({ name: 'esc_repair', arguments: { dryRun: false } }))
      expect(repairFix.report.refreshedCards).toBeGreaterThanOrEqual(1)
    } finally {
      await client.close()
    }
  })
})
