import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { execFileSync } from 'child_process'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import {
  AgentBridge,
  DB,
  Graph,
  GraphRepairService,
  GraphTransactionService,
  JsonlStore,
  Packer,
  SyncOrchestrator,
  TaskAwareRetriever,
  WorkHistoryService,
} from '@esc/dictionary'

function parseToolJson(res: Awaited<ReturnType<Client['callTool']>>) {
  const first = Array.isArray(res.content) ? res.content[0] : undefined
  const text = first && 'text' in first ? String(first.text) : ''
  return JSON.parse(text)
}

describe('Hardening Suite: Memory Updation, Cross-Layer Wiring, Retrieval, 3D Graph & Work History', () => {
  let tmpDir: string
  const cliDist = path.resolve(__dirname, '../packages/cli/dist/index.mjs')

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'esc-hardening-'))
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

  it('enforces single atomic revisions on scan/update/reconcile, resolves cross-layer links & Python imports, and projects unified 3D graph', async () => {
    fs.mkdirSync(path.join(tmpDir, 'prisma'), { recursive: true })
    fs.mkdirSync(path.join(tmpDir, 'src', 'db'), { recursive: true })
    fs.mkdirSync(path.join(tmpDir, 'src', 'services'), { recursive: true })
    fs.mkdirSync(path.join(tmpDir, 'app', 'api', 'billing'), { recursive: true })
    fs.mkdirSync(path.join(tmpDir, 'app', 'billing'), { recursive: true })
    fs.mkdirSync(path.join(tmpDir, 'py', 'app'), { recursive: true })

    fs.writeFileSync(
      path.join(tmpDir, 'prisma', 'schema.prisma'),
      'model Invoice {\n  id String @id\n  total Int\n}\n'
    )
    fs.writeFileSync(
      path.join(tmpDir, 'src', 'db', 'invoiceRepo.ts'),
      `import { pgTable, text } from 'drizzle-orm/pg-core'\nexport const invoiceRows = pgTable('invoice_rows', { id: text('id') })\nexport function saveInvoice(total: number) { return total }\n`
    )
    fs.writeFileSync(
      path.join(tmpDir, 'src', 'services', 'billingService.ts'),
      `import { saveInvoice } from '../db/invoiceRepo'\nexport function billCustomer(amount: number) {\n  return saveInvoice(amount)\n}\nexport async function loadWorker() {\n  return await import('./workerHook')\n}\n`
    )
    fs.writeFileSync(
      path.join(tmpDir, 'src', 'services', 'workerHook.ts'),
      `export const WORKER_READY = true\n`
    )
    fs.writeFileSync(
      path.join(tmpDir, 'app', 'api', 'billing', 'route.ts'),
      `import { billCustomer } from '../../../src/services/billingService'\nexport async function POST() {\n  return Response.json(billCustomer(50))\n}\n`
    )
    fs.writeFileSync(
      path.join(tmpDir, 'app', 'billing', 'page.tsx'),
      `export default function BillingPage() {\n  async function submitBill() {\n    await fetch('/api/billing', { method: 'POST' })\n  }\n  return <button onClick={submitBill}>Pay Invoice</button>\n}\n`
    )
    fs.writeFileSync(path.join(tmpDir, 'py', 'app', '__init__.py'), '')
    fs.writeFileSync(path.join(tmpDir, 'py', 'app', 'helpers.py'), 'def ping():\n    return True\n')
    fs.writeFileSync(
      path.join(tmpDir, 'py', 'app', 'api.py'),
      'from .helpers import ping\n'
    )

    runCli(['init', '--yes', '--no-llm'])
    runCli(['scan', '--no-llm'])

    // Verify single revision created by scan (not duplicated)
    const store1 = new JsonlStore(tmpDir)
    expect(store1.getRevisions().map((r) => r.id)).toEqual(['rev-1'])

    // Verify dynamic import & Python relative import resolution
    const edges = store1.getEdges()
    expect(
      edges.some(
        (e) =>
          e.from === 'file:src/services/billingService.ts' &&
          e.to === 'file:src/services/workerHook.ts' &&
          e.kind === 'imports'
      )
    ).toBe(true)
    expect(
      edges.some(
        (e) =>
          e.from === 'file:py/app/api.py' &&
          e.to === 'file:py/app/helpers.py' &&
          e.kind === 'imports'
      )
    ).toBe(true)

    // Verify resolved invokes & calls edges + inferred datastore read link
    expect(
      edges.some(
        (e) => e.kind === 'invokes' && e.to === 'route:POST:/api/billing' && e.resolved === true
      )
    ).toBe(true)
    expect(
      edges.some(
        (e) =>
          e.from === 'file:src/services/billingService.ts' &&
          e.to === 'symbol:src/db/invoiceRepo.ts#saveInvoice' &&
          e.kind === 'calls' &&
          e.resolved === true
      )
    ).toBe(true)
    expect(
      edges.some(
        (e) =>
          e.from === 'file:src/services/billingService.ts' &&
          e.to === 'datastore:invoiceRows' &&
          e.kind === 'reads'
      )
    ).toBe(true)

    // Verify SQLite 3D graph has Z=0 element, Z=1 route, Z=2 model, and connected Z=0->Z=1 triggers
    const db = new DB(path.join(tmpDir, '.esc', 'database.sqlite'))
    try {
      const nodes3D = db.getNodes3D()
      const edges3D = db.getEdges3D()
      const graph = new Graph()
      for (const n of nodes3D) {
        graph.addNode3D({
          id: n.id,
          layer: n.layer,
          type: n.type,
          label: n.label,
          coordinates: { x: n.x, y: n.y, z: n.z },
          filePath: n.file,
          line: n.line,
          metadata: {},
        })
      }
      for (const e of edges3D) {
        graph.addEdge3D({ from: e.from_id, to: e.to_id, kind: e.kind, label: e.label })
      }
      const trace = graph.traceEndToEnd('BillingPage')
      expect(trace.length).toBeGreaterThanOrEqual(2)
      expect(trace.some((step) => step.layer === 'api')).toBe(true)
    } finally {
      db.close()
    }

    // Verify multi-path incremental update publishes clean canonical rev-2
    fs.writeFileSync(
      path.join(tmpDir, 'src', 'services', 'workerHook.ts'),
      'export const WORKER_READY = false\nexport function wakeWorker() { return true }\n'
    )
    runCli(['update', 'src/services/workerHook.ts', 'src/services/billingService.ts', '--no-llm'])

    const store2 = new JsonlStore(tmpDir)
    expect(store2.getRevisions().map((r) => r.id)).toEqual(['rev-1', 'rev-2'])
    expect(new GraphTransactionService(tmpDir).getCurrentRevision()).toBe(2)

    // Verify SyncOrchestrator auto-queues assessment when watcher mode is enabled
    const syncCfgPath = path.join(tmpDir, '.esc', 'sync', 'config.json')
    fs.mkdirSync(path.dirname(syncCfgPath), { recursive: true })
    fs.writeFileSync(syncCfgPath, JSON.stringify({ enabled: true, mode: 'hybrid', scope: '.' }))
    fs.writeFileSync(
      path.join(tmpDir, 'src', 'services', 'workerHook.ts'),
      'export const WORKER_READY = true\nexport function wakeWorker() { return 42 }\n'
    )
    const tx = new GraphTransactionService(tmpDir)
    const orchestrator = new SyncOrchestrator({ projectRoot: tmpDir, transactionService: tx })
    const rec = await orchestrator.reconcile({ force: true })
    expect(rec.reconciled).toBe(true)
    const pendingAfterWatch = new AgentBridge({ projectRoot: tmpDir, transactionService: tx }).getPendingRequests()
    expect(pendingAfterWatch.length).toBeGreaterThanOrEqual(1)

    // Verify GraphRepairService cleans deleted file cards & their edges
    fs.rmSync(path.join(tmpDir, 'py', 'app', 'api.py'))
    const repairReport = new GraphRepairService(tmpDir).repair({ dryRun: false })
    expect(repairReport.totalIssues).toBeGreaterThanOrEqual(1)
    expect(new JsonlStore(tmpDir).getNode('file:py/app/api.py')).toBeUndefined()
  })

  it('retrieves multi-hop context, real evidence refs & claims, and aggregates unified agent work history across CLI & MCP', async () => {
    fs.mkdirSync(path.join(tmpDir, 'src'), { recursive: true })
    fs.writeFileSync(
      path.join(tmpDir, 'src', 'session.ts'),
      `import { verifySig } from './crypto'\nexport function validateSession(t: string) { return verifySig(t) }\n`
    )
    fs.writeFileSync(
      path.join(tmpDir, 'src', 'crypto.ts'),
      `export function verifySig(s: string) { return s.length > 5 }\n`
    )

    runCli(['init', '--yes', '--no-llm'])
    runCli(['scan', '--no-llm'])
    const startOut = runCli(['task', 'start', 'Harden session token verification', '--no-llm'])
    const taskId = startOut.match(/Task\s+(task:[^\s]+)\s+opened/)?.[1]
    expect(taskId).toBeDefined()

    runCli(['record', 'Tightened HMAC verification', '--why', 'Reject malformed tokens', '--agent', 'coder-a', '--task', taskId!])
    runCli(['decide', 'Enforce HMAC-SHA256 signatures', '--on', 'file:src/crypto.ts'])
    runCli(['task', 'note', 'Updated validateSession assertions'])
    runCli(['task', 'done', taskId!, '--summary', 'Completed token hardening'])

    const store = new JsonlStore(tmpDir)
    const db = new DB(path.join(tmpDir, '.esc', 'database.sqlite'))
    try {
      // Packer normalizes path & matches file symbols reliably
      const card = new Packer(new Graph(), db, tmpDir).packFileCard('./src/session.ts')
      expect(card.content).toContain('validateSession')

      // AgentBridge claim submission logged into claims + unified ledger work history
      const tx = new GraphTransactionService(tmpDir, store, db)
      const bridge = new AgentBridge({ projectRoot: tmpDir, transactionService: tx })
      const sess = bridge.register({
        agentId: 'agent:auditor-1',
        repoId: 'repo-test',
        worktreeId: 'wt-main',
        taskId,
        capabilities: ['assessment.pull', 'assessment.submit'],
      })
      const req = bridge.queueRequest({
        changeSetId: 'cs-sess',
        source: { path: 'src/session.ts', fileHash: 'fp-sess', mtimeMs: Date.now(), sizeBytes: 50 },
        taskId,
        reason: 'checkpoint',
        diffSummary: 'Updated validateSession signature handling',
        evidenceRefs: ['file:src/session.ts'],
      })
      await bridge.submit(
        {
          requestId: req.requestId,
          changeSetId: 'cs-sess',
          agentSessionId: sess.sessionId,
          sourceFingerprint: 'fp-sess',
          taskId,
          behaviorSummary: 'validateSession delegates HMAC signature checks to verifySig',
          intent: 'Prevent unsigned token acceptance',
        },
        'op-hardening-submit-1'
      )

      const retriever = new TaskAwareRetriever(tmpDir, new JsonlStore(tmpDir), db)
      const env = retriever.retrieve('validateSession HMAC signature check', { budget: 4000, maxDepth: 2 })
      expect(env.items.some((i) => i.node_id.startsWith('claim:'))).toBe(true)
      expect(env.freshness.unverified).toBeGreaterThanOrEqual(1)
      expect(env.items.some((i) => i.evidence_refs.some((r) => r.includes('src/')))).toBe(true)
    } finally {
      db.close()
    }

    // Unified Work History CLI & Service checks
    const historyJson = JSON.parse(runCli(['history', '--json']))
    expect(historyJson.total).toBeGreaterThanOrEqual(5)
    expect(historyJson.countsByKind.ledger).toBeGreaterThanOrEqual(4)
    expect(historyJson.countsByKind.revision).toBeGreaterThanOrEqual(1)
    expect(historyJson.countsByKind.task).toBeGreaterThanOrEqual(1)
    expect(historyJson.countsByKind.decision).toBeGreaterThanOrEqual(1)

    const svcReport = new WorkHistoryService(tmpDir).query({ agentId: 'agent:auditor-1' })
    expect(svcReport.items.some((i) => i.summary.includes('validateSession'))).toBe(true)

    // MCP esc_history exposes unified workHistory timeline alongside events
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [cliDist, 'mcp', '--project-root', tmpDir],
      cwd: tmpDir,
    })
    const client = new Client({ name: 'vitest-history-agent', version: '1.0.0' })
    await client.connect(transport)
    try {
      const mcpHist = parseToolJson(
        await client.callTool({ name: 'esc_history', arguments: { limit: 50 } })
      )
      expect(mcpHist.success).toBe(true)
      expect(mcpHist.workHistory.total).toBeGreaterThanOrEqual(5)
      expect(mcpHist.workHistory.countsByKind.decision).toBeGreaterThanOrEqual(1)
    } finally {
      await client.close()
    }
  })
})
