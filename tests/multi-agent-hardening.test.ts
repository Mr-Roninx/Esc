import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { execFileSync } from 'child_process'
import { DB, GraphDiffEngine, JsonlStore, ArchitectureRuleEngine, RulesChecker, TaskAwareRetriever, WorkHistoryService } from '@esc/dictionary'
import { cmdInit } from '../packages/cli/src/commands/init'
import { cmdScan } from '../packages/cli/src/commands/scan'
import { cmdUpdate } from '../packages/cli/src/commands/update'
import { cmdTaskStart, cmdTaskDone } from '../packages/cli/src/commands/task'
import { cmdDecide } from '../packages/cli/src/commands/decide'
import { cmdJob } from '../packages/cli/src/commands/job'
import { createEscServer } from '../packages/cli/src/commands/serve'

describe('Multi-Agent Hardening Regression Suite', () => {
  let tmpDir: string
  let origCwd: string

  beforeEach(() => {
    origCwd = process.cwd()
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'esc-ma-regress-'))
    process.chdir(tmpDir)

    fs.mkdirSync(path.join(tmpDir, 'prisma'), { recursive: true })
    fs.mkdirSync(path.join(tmpDir, 'src', 'services'), { recursive: true })
    fs.mkdirSync(path.join(tmpDir, 'app', 'api', 'invoices'), { recursive: true })
    fs.mkdirSync(path.join(tmpDir, 'app', 'invoices'), { recursive: true })
    fs.mkdirSync(path.join(tmpDir, 'workers'), { recursive: true })

    fs.writeFileSync(
      path.join(tmpDir, 'prisma', 'schema.prisma'),
      `model User {\n  id String @id\n  email String @unique\n}\n\nmodel Invoice {\n  id String @id\n  amountCents Int\n}\n`,
    )
    fs.writeFileSync(
      path.join(tmpDir, 'src', 'services', 'authGuard.ts'),
      `export function requireSession(header: string | null) {\n  if (!header) throw new Error('Unauthorized')\n  return { userId: 'u1' }\n}\n`,
    )
    fs.writeFileSync(
      path.join(tmpDir, 'src', 'services', 'invoiceService.ts'),
      `export async function listInvoices() {\n  return []\n}\nexport async function createInvoice(amountCents: number) {\n  return { id: 'inv_1', amountCents }\n}\n`,
    )
    fs.writeFileSync(
      path.join(tmpDir, 'app', 'api', 'invoices', 'route.ts'),
      `import { listInvoices, createInvoice } from '../../../src/services/invoiceService'\nexport async function GET() {\n  return Response.json(await listInvoices())\n}\nexport async function POST(req: Request) {\n  const body = await req.json()\n  return Response.json(await createInvoice(body.amountCents), { status: 201 })\n}\n`,
    )
    fs.writeFileSync(
      path.join(tmpDir, 'app', 'invoices', 'page.tsx'),
      `export default function InvoicesPage() {\n  async function submitInvoice() {\n    await fetch('/api/invoices', { method: 'POST', body: JSON.stringify({ amountCents: 100 }) })\n  }\n  return <button onClick={submitInvoice}>Create Invoice</button>\n}\n`,
    )
    fs.writeFileSync(
      path.join(tmpDir, 'workers', 'helpers.py'),
      `def format_currency(cents: int) -> str:\n    return f"\${cents / 100:.2f}"\n`,
    )
    fs.writeFileSync(
      path.join(tmpDir, 'workers', 'reconcile.py'),
      `from .helpers import format_currency\n\ndef reconcile_invoice(cents: int) -> str:\n    return format_currency(cents)\n`,
    )
  })

  afterEach(() => {
    process.chdir(origCwd)
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    } catch {
      // ignore transient Windows lock
    }
  })

  it('supports concurrent agent tasks, full attribution, accurate incremental diff, 3D graph referential integrity, rules, jobs, and /api/history', async () => {
    await cmdInit({ yes: true, 'no-llm': true })
    fs.writeFileSync(
      path.join(tmpDir, '.esc', 'rules.yml'),
      `rules:\n  - id: require-invoice-auth\n    description: All /api/invoices POST mutations must verify auth via requireSession\n    severity: error\n`,
    )

    await cmdScan({ 'no-llm': true })

    // 1. Declarative route_auth rule should catch unauthenticated POST /api/invoices before fix
    const preRuleViolations = new ArchitectureRuleEngine(tmpDir).check()
    expect(preRuleViolations.some((v) => v.ruleId === 'require-invoice-auth')).toBe(true)

    // 2. Method-specific fetch -> route:POST:/api/invoices (no false GET invokes edge)
    const storeBefore = new JsonlStore(tmpDir)
    const invokesEdges = storeBefore.getEdges('invokes')
    expect(invokesEdges.some((e) => e.to === 'route:POST:/api/invoices')).toBe(true)
    expect(invokesEdges.some((e) => e.to === 'route:GET:/api/invoices')).toBe(false)

    // 3. Python edge evidence parser tag must be 'python', not 'typescript'
    const pyEdge = storeBefore.getEdges('imports').find((e) => e.from === 'file:workers/reconcile.py')
    expect(pyEdge?.evidence?.[0]?.parser).toBe('python')

    // 4. Concurrent open tasks scoped by --agent must NOT block each other
    cmdTaskStart('Secure POST /api/invoices', { 'no-llm': true, agent: 'agent-backend' })
    cmdTaskStart('Add sum_cents helper in Python', { 'no-llm': true, agent: 'agent-python' })
    const taskFiles = fs.readdirSync(path.join(tmpDir, '.esc', 'tasks')).filter((f) => f.endsWith('.json'))
    expect(taskFiles.length).toBe(2)

    const tasksParsed = taskFiles.map((f) => JSON.parse(fs.readFileSync(path.join(tmpDir, '.esc', 'tasks', f), 'utf-8')))
    const backendTask = tasksParsed.find((t) => t.agent?.id === 'agent-backend')
    const pythonTask = tasksParsed.find((t) => t.agent?.id === 'agent-python')
    expect(backendTask).toBeDefined()
    expect(pythonTask).toBeDefined()

    // 5. Modify POST handler + Python helper and run scoped incremental updates
    fs.writeFileSync(
      path.join(tmpDir, 'app', 'api', 'invoices', 'route.ts'),
      `import { listInvoices, createInvoice } from '../../../src/services/invoiceService'\nimport { requireSession } from '../../../src/services/authGuard'\nexport async function GET() {\n  return Response.json(await listInvoices())\n}\nexport async function POST(req: Request) {\n  requireSession(req.headers.get('authorization'))\n  const body = await req.json()\n  return Response.json(await createInvoice(body.amountCents), { status: 201 })\n}\n`,
    )
    fs.writeFileSync(
      path.join(tmpDir, 'workers', 'helpers.py'),
      `def format_currency(cents: int) -> str:\n    return f"\${cents / 100:.2f}"\n\ndef sum_cents(values: list[int]) -> int:\n    return sum(values)\n`,
    )

    cmdDecide('Enforce requireSession on POST /api/invoices', {
      on: 'route:POST:/api/invoices',
      agent: 'agent-backend',
    })
    await cmdUpdate({ paths: ['app/api/invoices/route.ts'], 'no-llm': true, agent: 'agent-backend' })
    await cmdUpdate({ paths: ['workers/helpers.py'], 'no-llm': true, agent: 'agent-python' })

    // Incremental diff must NOT record false removals of surviving exports/symbols
    const diffRes = new GraphDiffEngine(tmpDir).diff('rev-1', 'rev-3')
    expect(diffRes.removedNodes.some((n) => n.id.includes('format_currency') || n.id.endsWith('#GET') || n.id.endsWith('#POST'))).toBe(false)
    expect(diffRes.removedEdges.some((e) => e.kind === 'exposes')).toBe(false)

    // Route auth violation should now clear + purpose.text should reflect sum_cents
    expect(new ArchitectureRuleEngine(tmpDir).check().some((v) => v.ruleId === 'require-invoice-auth')).toBe(false)
    const storeAfter = new JsonlStore(tmpDir)
    const helperFile = storeAfter.getNode('file:workers/helpers.py') as any
    expect(helperFile?.purpose?.text).toContain('sum_cents')

    // Complete both agent tasks
    cmdTaskDone(backendTask.id, 'Protected POST with requireSession', { agent: 'agent-backend' })
    cmdTaskDone(pythonTask.id, 'Added sum_cents helper', { agent: 'agent-python' })

    // Unified history attributes tasks & decisions to their respective agents
    const backendHist = new WorkHistoryService(tmpDir).query({ agentId: 'agent-backend' })
    expect(backendHist.countsByKind.task).toBeGreaterThanOrEqual(1)
    expect(backendHist.countsByKind.decision).toBeGreaterThanOrEqual(1)
    const doneBackendTask = JSON.parse(
      fs.readFileSync(path.join(tmpDir, '.esc', 'tasks', `${backendTask.id.replace(/[^a-zA-Z0-9_-]/g, '_')}.json`), 'utf-8'),
    )
    expect(doneBackendTask.touchedFiles).toContain('app/api/invoices/route.ts')

    // SQLite projections: flow_definitions preserved across incremental updates, models deduplicated, rules synced
    const db = new DB(path.join(tmpDir, '.esc', 'database.sqlite'))
    try {
      expect(db.getFlows().length).toBeGreaterThanOrEqual(3)
      const models = db.getModels()
      const invoiceRows = models.filter((m) => m.name === 'Invoice')
      expect(invoiceRows.length).toBe(1)
      expect(db.getArchitectureRules().length).toBeGreaterThanOrEqual(1)
    } finally {
      db.close()
    }

    // 6. Job --tasks custom creation + optional job status
    await cmdJob(['create', 'Billing rollout', '--tasks', 'Add auth guard;Update page UI;Audit memory'])
    const dbJobs = new DB(path.join(tmpDir, '.esc', 'database.sqlite'))
    try {
      const jobs = dbJobs.getJobs()
      expect(jobs.length).toBe(1)
      const subtasks = dbJobs.getJobTasks(jobs[0].id)
      expect(subtasks.map((t: any) => t.title)).toEqual(['Add auth guard', 'Update page UI', 'Audit memory'])
    } finally {
      dbJobs.close()
    }

    // 7. Live HTTP endpoints: /api/graph/3d referential integrity & /api/history
    const srv = await createEscServer({ projectRoot: tmpDir, port: 0, host: '127.0.0.1' })
    try {
      const graphRes = await fetch(`http://127.0.0.1:${srv.port}/api/graph/3d`)
      expect(graphRes.status).toBe(200)
      const graphJson = (await graphRes.json()) as {
        nodes: Array<{ id: string; layer: string; z: number }>
        edges: Array<{ from_id: string; to_id: string }>
      }
      const nodeIds = new Set(graphJson.nodes.map((n) => n.id))
      expect(nodeIds.has('file:workers/helpers.py')).toBe(true)
      expect(graphJson.nodes.find((n) => n.id === 'component:app/invoices/page.tsx#InvoicesPage')?.z).toBe(0)
      for (const e of graphJson.edges) {
        expect(nodeIds.has(e.from_id)).toBe(true)
        expect(nodeIds.has(e.to_id)).toBe(true)
      }

      const histRes = await fetch(`http://127.0.0.1:${srv.port}/api/history?agent=agent-backend`)
      expect(histRes.status).toBe(200)
      const histJson = (await histRes.json()) as { total: number; items: any[] }
      expect(histJson.total).toBeGreaterThan(0)
    } finally {
      await srv.close()
    }
  })

  it('supports built CLI positional esc diff and esc status --json', async () => {
    await cmdInit({ yes: true, 'no-llm': true })
    await cmdScan({ 'no-llm': true })
    fs.writeFileSync(path.join(tmpDir, 'src', 'services', 'extra.ts'), `export function ping() { return 'pong' }\n`)
    await cmdUpdate({ paths: ['src/services/extra.ts'], 'no-llm': true })

    const cliDist = path.resolve(origCwd, 'packages/cli/dist/index.mjs')
    const statusJsonRaw = execFileSync(process.execPath, [cliDist, 'status', '--json'], {
      cwd: tmpDir,
      encoding: 'utf-8',
    })
    const statusObj = JSON.parse(statusJsonRaw)
    expect(statusObj.integrity).toBe('OK')
    expect(statusObj.filesIndexed).toBeGreaterThanOrEqual(8)

    const diffOut = execFileSync(process.execPath, [cliDist, 'diff', 'rev-1', 'rev-2'], {
      cwd: tmpDir,
      encoding: 'utf-8',
    })
    expect(diffOut).toContain('Comparing: rev-1 -> rev-2')
  })

  it('parses UTF-8 BOM-prefixed .esc/rules.yml and .esc/rules.json files cleanly', async () => {
    await cmdInit({ yes: true, 'no-llm': true })
    fs.writeFileSync(
      path.join(tmpDir, '.esc', 'rules.yml'),
      `\uFEFFrules:\n  - id: require-invoice-auth\n    description: All /api/invoices POST mutations must verify auth\n    severity: error\n`,
    )
    await cmdScan({ 'no-llm': true })

    const engine = new ArchitectureRuleEngine(tmpDir)
    expect(engine.getConfiguredRules().some((r) => r.id === 'require-invoice-auth')).toBe(true)
    expect(engine.check().some((v) => v.ruleId === 'require-invoice-auth')).toBe(true)
    expect(new RulesChecker(tmpDir).check().some((v) => v.rule === 'require-invoice-auth')).toBe(true)

    fs.rmSync(path.join(tmpDir, '.esc', 'rules.yml'))
    fs.writeFileSync(
      path.join(tmpDir, '.esc', 'rules.json'),
      `\uFEFF${JSON.stringify({
        rules: [
          {
            id: 'require-invoice-auth-json',
            type: 'route_auth',
            pathPattern: '/api/invoices',
            method: 'POST',
            requireAuth: true,
            severity: 'error',
          },
        ],
      })}`,
    )
    expect(new ArchitectureRuleEngine(tmpDir).check().some((v) => v.ruleId === 'require-invoice-auth-json')).toBe(true)
  })

  it('prevents dotted global symbol mislinking, skips markdown secrets, filters TS generics from JSX, extracts class method flows, prunes stale file edges, and prioritizes source retrieval', async () => {
    fs.mkdirSync(path.join(tmpDir, 'packages', 'ui', 'components'), { recursive: true })
    fs.mkdirSync(path.join(tmpDir, 'packages', 'dictionary', 'src'), { recursive: true })
    fs.mkdirSync(path.join(tmpDir, 'packages', 'cli'), { recursive: true })
    fs.mkdirSync(path.join(tmpDir, 'esc-audit-20261123'), { recursive: true })

    fs.writeFileSync(
      path.join(tmpDir, 'packages', 'dictionary', 'src', 'engine.ts'),
      `export function parse(input: string) { return input.trim() }\nexport class SyncEngine {\n  syncState(flag: boolean) {\n    if (flag) { return parse('ok') }\n    return 'idle'\n  }\n}\n`,
    )
    fs.writeFileSync(
      path.join(tmpDir, 'packages', 'ui', 'components', 'Badge.tsx'),
      `export function Badge({ label }: { label: string }) { return <span>{label}</span> }\n`,
    )
    fs.writeFileSync(
      path.join(tmpDir, 'packages', 'ui', 'components', 'Viewer.tsx'),
      `import { useState } from 'react'\nimport { Badge } from './Badge'\ninterface Plan { id: string }\nconst placeholder = '<YOUR_ESC_API_KEY>'\nexport function Viewer({ raw }: { raw: string }) {\n  const [plan] = useState<Plan | null>(null)\n  const parsed = JSON.parse(raw)\n  const prefix = placeholder\n  return <div data-prefix={prefix}><Badge label={plan?.id || parsed.id} /></div>\n}\n`,
    )
    fs.writeFileSync(
      path.join(tmpDir, 'packages', 'cli', 'src-http-server.ts'),
      `export function handleRequest(pathname: string, method: string) {\n  if (pathname === '/api/jobs' && method === 'GET') return { jobs: [] }\n  if (pathname === '/api/jobs/claim' && method === 'POST') return { ok: true }\n  return null\n}\n`,
    )
    fs.writeFileSync(
      path.join(tmpDir, 'esc-audit-20261123', '07_SECURITY.md'),
      `# Example\nAWS Access Key: AKIAIOSFODNN7EXAMPLE\n`,
    )
    fs.writeFileSync(
      path.join(tmpDir, 'esc-audit-20261123', 'runner.mjs'),
      `export function runEngineWatcher() { return 'audit' }\n`,
    )

    await cmdInit({ yes: true, 'no-llm': true })
    // Inject a stale legacy edge referencing a deleted file before full scan
    const preStore = new JsonlStore(tmpDir)
    preStore.upsertEdge({
      from: 'file:packages/ui/components/DeletedButton.tsx',
      to: 'file:packages/ui/components/Viewer.tsx',
      kind: 'imports',
      source: 'parsed',
      resolved: true,
    })

    await cmdScan({ full: true, 'no-llm': true })

    const store = new JsonlStore(tmpDir)
    const callsEdges = store.getEdges('calls')
    // JSON.parse in UI Viewer must NOT cross-link to dictionary/src/engine.ts#parse
    expect(callsEdges.some((e) => e.from === 'file:packages/ui/components/Viewer.tsx' && e.to === 'symbol:packages/dictionary/src/engine.ts#parse')).toBe(false)

    // Real JSX <Badge /> must stay rendered, while TS generic useState<Plan | null> must NOT become component:Plan
    const rendersEdges = store.getEdges('renders')
    expect(rendersEdges.some((e) => e.to.includes('#Badge'))).toBe(true)
    expect(rendersEdges.some((e) => e.to === 'component:Plan')).toBe(false)
    expect(rendersEdges.some((e) => e.to === 'component:YOUR_ESC_API_KEY')).toBe(false)

    // Native HTTP pathname dispatcher routes must be extracted
    expect(store.getNode('route:GET:/api/jobs')).toBeDefined()
    expect(store.getNode('route:POST:/api/jobs/claim')).toBeDefined()

    // Stale deleted-file edge must be pruned on full scan
    expect(store.getEdges().some((e) => e.from === 'file:packages/ui/components/DeletedButton.tsx')).toBe(false)

    // Class method SyncEngine.syncState must be extracted as a flow
    const flows = store.getNodes('flow') as any[]
    expect(flows.some((f) => f.name === 'syncState')).toBe(true)

    // Markdown doc with AKIA example must NOT trigger secret violation
    expect(new ArchitectureRuleEngine(tmpDir).check().some((v) => v.ruleId === 'no-hardcoded-secrets')).toBe(false)
    expect(new RulesChecker(tmpDir).check().some((v) => v.rule === 'no-hardcoded-secrets')).toBe(false)

    // TaskAwareRetriever must rank source packages ahead of esc-audit fixture runner
    const retrieval = await new TaskAwareRetriever(tmpDir).retrieve('Fix syncState engine parse bug', { maxDepth: 2 })
    const topIds = retrieval.items.slice(0, 4).map((i) => i.node_id)
    expect(topIds.some((id) => id.includes('packages/dictionary/src/engine.ts'))).toBe(true)
    expect(retrieval.items.some((i) => i.node_id.endsWith('#prefix'))).toBe(false)
  })
})
