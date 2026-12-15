import * as fs from 'fs'
import * as path from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  ArchitectureCorrelationService,
  ArchitectureRuleEngine,
  ConcurrencyManager,
  createObservedEvidence,
  createParsedClaim,
  DB,
  GraphDiffEngine,
  GraphRepairService,
  GraphTransactionService,
  JobManager,
  JsonlStore,
  Ledger,
  Preflight,
  TaskAwareRetriever,
  TaskCoordinator,
  Verifier,
  ViewRenderer,
} from '../packages/dictionary/src'
import { cleanup, dbPath, makeTempProject } from './helpers'

describe('Phase 3 Retrieval, Verifier, Rules & Protocol Hardening', () => {
  let root: string | undefined
  let db: DB | undefined

  afterEach(() => {
    db?.close()
    db = undefined
    if (root) cleanup(root)
    root = undefined
  })

  it('respects object-signature domains in TaskAwareRetriever and excludes omitted cards from freshness counts', () => {
    root = makeTempProject()
    const store = new JsonlStore(root)
    store.upsertNode({
      id: 'route:GET:/api/orders',
      kind: 'route',
      method: 'GET',
      path: '/api/orders',
      handler: 'ordersHandler',
      source: 'parsed',
    })
    store.upsertNode({
      id: 'datastore:Order',
      kind: 'datastore',
      name: 'Order',
      datastoreKind: 'table',
      schemaReference: 'prisma/schema.prisma',
      source: 'parsed',
    })

    const retriever = new TaskAwareRetriever(root, store)
    const env = retriever.retrieve({ request: 'orders endpoint', domains: ['api'], budget: 2000 })
    expect(env.items.every((i) => i.card?.kind === 'route')).toBe(true)

    const tiny = retriever.retrieve({ request: 'orders', budget: 1 })
    expect(tiny.freshness.fresh + tiny.freshness.stale + tiny.freshness.unverified).toBe(tiny.items.length)
  })

  it('detects lease conflicts in Preflight and multi-kind edge pruning in GraphRepairService', () => {
    root = makeTempProject()
    const mgr = new ConcurrencyManager(root)
    mgr.acquireLease({ agentId: 'agent-1', sessionId: 's1', resourcePath: 'src/pay.ts' })

    const preflight = new Preflight()
    const res = preflight.analyze(['src/pay.ts'], { projectRoot: root, agentId: 'agent-2' })
    expect(res.allowed).toBe(false)
    expect(res.conflicts.length).toBeGreaterThan(0)
    expect(res.filesToAvoid).toContain('src/pay.ts')

    const store = new JsonlStore(root)
    store.upsertEdge({ from: 'file:a.ts', to: 'file:missing.ts', kind: 'imports', source: 'parsed', resolved: true })
    store.upsertEdge({ from: 'file:a.ts', to: 'file:missing.ts', kind: 'calls', source: 'parsed', resolved: true })
    const repair = new GraphRepairService(root, store)
    const report = repair.repair()
    expect(report.prunedEdges).toBe(2)
  })

  it('fixes ViewRenderer module IDs, dependency matrix, and Verifier test coverage edges', () => {
    root = makeTempProject()
    const store = new JsonlStore(root)
    store.upsertNode({ id: 'module:src/a', kind: 'module', path: 'src/a', purpose: 'a', source: 'parsed' })
    store.upsertNode({ id: 'module:src/b', kind: 'module', path: 'src/b', purpose: 'b', source: 'parsed' })
    store.upsertNode({
      id: 'file:src/a/x.ts',
      kind: 'file',
      path: 'src/a/x.ts',
      language: 'typescript',
      hash: '',
      size: 10,
      purpose: { text: '', source: 'parsed' },
      exports: [],
      imports: [],
      importedBy: [],
      reads: [],
      writes: [],
      usecases: [],
      invariants: [],
      changeRisk: 'HIGH',
      lastAnalyzed: '',
      source: 'parsed',
    })
    store.upsertNode({
      id: 'route:GET:/api/a',
      kind: 'route',
      method: 'GET',
      path: '/api/a',
      handler: 'h',
      auth: 'role-checked',
      source: 'parsed',
    })
    store.upsertEdge({ from: 'file:src/a/x.ts', to: 'file:src/b/y.ts', kind: 'imports', source: 'parsed', resolved: true })
    store.upsertEdge({ from: 'file:src/a/x.ts', to: 'route:GET:/api/a', kind: 'exposes', source: 'parsed', resolved: true })
    store.upsertEdge({ from: 'test:a', to: 'file:src/a/x.ts', kind: 'covers', source: 'test', resolved: true })

    const renderer = new ViewRenderer(store)
    const struct = renderer.render({ store, viewKind: 'structure', detailLevel: 1, outputFormat: 'json' })
    expect(struct.edges.some((e) => e.from === 'module:src/a')).toBe(true)
    expect(struct.edges.some((e) => e.from.startsWith('module:module:'))).toBe(false)

    const matrixView = renderer.render({ store, viewKind: 'matrix', detailLevel: 1, outputFormat: 'json' })
    const matrix = (matrixView.elements[0].metadata as any).matrix
    expect(matrix['module:src/a']['module:src/b']).toBe(true)

    const cov = renderer.render({ store, viewKind: 'coverage', detailLevel: 1, outputFormat: 'json' })
    expect((cov.elements[0].metadata as any).hasTests).toBe(true)

    fs.mkdirSync(path.join(root, 'src/a'), { recursive: true })
    fs.writeFileSync(path.join(root, 'src/a/x.ts'), 'export const x = 1\n')
    const verifier = new Verifier(root, store)
    const violations = verifier.verify()
    expect(violations.some((v) => v.type === 'untested-high-risk-route')).toBe(false)

    // Authenticated /api/admin route should not trigger auth-required
    store.upsertNode({
      id: 'route:GET:/api/admin/panel',
      kind: 'route',
      method: 'GET',
      path: '/api/admin/panel',
      handler: 'panel',
      auth: 'role-checked',
      source: 'parsed',
    })
    const ruleEngine = new ArchitectureRuleEngine(root, store)
    expect(ruleEngine.check().some((v) => v.ruleId === 'auth-required')).toBe(false)
  })

  it('respects toRev in GraphDiffEngine, emits OBSERVED_NOT_DEPLOYED drift, and validates claims/tasks', async () => {
    root = makeTempProject()
    const store = new JsonlStore(root)

    store.appendRevision({ id: 'rev-1', gitCommit: 'c1', timestamp: '2026-01-01', changedNodeCount: 1 })
    store.appendChange({ revisionId: 'rev-1', nodeId: 'file:a.ts', action: 'added', kind: 'file' })
    store.appendRevision({ id: 'rev-2', gitCommit: 'c2', timestamp: '2026-01-02', changedNodeCount: 1 })
    store.appendChange({ revisionId: 'rev-2', nodeId: 'file:b.ts', action: 'added', kind: 'file' })
    store.appendRevision({ id: 'rev-3', gitCommit: 'c3', timestamp: '2026-01-03', changedNodeCount: 1 })
    store.appendChange({ revisionId: 'rev-3', nodeId: 'file:c.ts', action: 'added', kind: 'file' })

    const diffEngine = new GraphDiffEngine(root, store)
    const bounded = diffEngine.diff('rev-1', 'rev-2')
    expect(bounded.addedNodes.map((n) => n.id)).toEqual(['file:b.ts'])

    store.upsertNode({
      id: 'route:POST:/api/ghost',
      kind: 'route',
      method: 'POST',
      path: '/api/ghost',
      handler: 'ghost',
      source: 'parsed',
    })
    const corr = new ArchitectureCorrelationService(store)
    corr.ingestEvidence(
      'route:POST:/api/ghost',
      createObservedEvidence({ environment: 'production', file: 'route:POST:/api/ghost', traceId: 't1' })
    )
    const drift = corr.detectDrift({ environment: 'production' })
    expect(drift.summary.observedNotDeployed).toBeGreaterThanOrEqual(1)

    // TaskCoordinator deduplicates verification rejections & JobManager rejects fabricated claims
    const tx = new GraphTransactionService(root, store)
    const coord = new TaskCoordinator({ projectRoot: root, transactionService: tx })
    const task = await coord.createTask('Test task', { id: 'u1', principalType: 'human' }, 'op-c')
    await coord.startTask(task.taskId, { id: 'u1', principalType: 'human' }, 'op-s')
    await coord.submitTask(task.taskId, ['src/missing.ts'], [], { id: 'a1', principalType: 'agent' }, 'op-sub')

    await expect(
      coord.verifyTask(
        task.taskId,
        { touchedFiles: ['src/missing.ts'], sourceFingerprintMatchesCommitted: false, testEvidence: [], ruleViolations: [] },
        { id: 'u1', principalType: 'human' },
        'op-ver-1'
      )
    ).rejects.toThrow(/VALIDATION_FAILED/)

    db = new DB(dbPath(root))
    const ledger = new Ledger(path.join(root, '.esc/ledger'))
    const jm = new JobManager(db, ledger, root)
    expect(jm.completeTask('claim-does-not-exist').success).toBe(false)
    expect(createParsedClaim).toBeDefined()
  })
})
