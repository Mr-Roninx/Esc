import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import {
  ConcurrencyManager,
  GraphRepairService,
  GraphDiffEngine,
  JsonlStore,
} from '@esc/dictionary'

const TEST_ROOT = path.resolve(__dirname, '../.tmp-concurrency-test')

function cleanup(dir: string): void {
  if (fs.existsSync(dir)) {
    try {
      fs.rmSync(dir, { recursive: true, force: true })
    } catch {
      // ignore
    }
  }
}

describe('Phase 5: Concurrency, Repair & Temporal Diffing', () => {
  beforeEach(() => {
    cleanup(TEST_ROOT)
    fs.mkdirSync(path.join(TEST_ROOT, '.esc', 'graph'), { recursive: true })
    fs.mkdirSync(path.join(TEST_ROOT, '.esc', 'history'), { recursive: true })
    fs.mkdirSync(path.join(TEST_ROOT, 'src'), { recursive: true })
  })

  afterEach(() => {
    cleanup(TEST_ROOT)
  })

  it('manages multi-agent sessions, advisory leases, and detects conflicts', () => {
    const manager = new ConcurrencyManager(TEST_ROOT)

    // 1. Register Session
    const session1 = manager.registerSession({
      sessionId: 'sess-001',
      agentId: 'agent-alice',
      model: 'gemini-pro',
      role: 'builder',
    })
    expect(session1.sessionId).toBe('sess-001')
    expect(manager.listSessions()).toHaveLength(1)

    // 2. Acquire Lease
    const lease1 = manager.acquireLease({
      agentId: 'agent-alice',
      sessionId: 'sess-001',
      resourcePath: 'src/api/auth.ts',
      ttlSeconds: 60,
    })
    expect(lease1.success).toBe(true)
    expect(lease1.lease?.resourcePath).toBe('src/api/auth.ts')

    // 3. Second agent tries to acquire same resource -> Conflict
    const lease2 = manager.acquireLease({
      agentId: 'agent-bob',
      sessionId: 'sess-002',
      resourcePath: 'src/api/auth.ts',
      ttlSeconds: 60,
    })
    expect(lease2.success).toBe(false)
    expect(lease2.conflict).toBeDefined()
    expect(lease2.conflict?.agentId).toBe('agent-alice')

    // 4. Conflict detection check
    const conflicts = manager.checkConflicts('agent-bob', ['src/api/auth.ts', 'src/other.ts'])
    expect(conflicts).toHaveLength(1)
    expect(conflicts[0].resourcePath).toBe('src/api/auth.ts')

    // 5. Release lease
    const released = manager.releaseLease('agent-alice', 'src/api/auth.ts')
    expect(released).toBe(true)

    // Now bob can acquire
    const leaseBob = manager.acquireLease({
      agentId: 'agent-bob',
      sessionId: 'sess-002',
      resourcePath: 'src/api/auth.ts',
    })
    expect(leaseBob.success).toBe(true)
  })

  it('self-heals graph by detecting and pruning dangling edges', () => {
    const store = new JsonlStore(TEST_ROOT)

    // Only node A exists, node B was deleted
    store.upsertNode({
      id: 'file:src/a.ts',
      kind: 'file',
      path: 'src/a.ts',
      language: 'typescript',
      hash: 'h-a',
      size: 10,
      purpose: { text: 'A', source: 'parsed' },
      exports: [],
      imports: [],
      importedBy: [],
      reads: [],
      writes: [],
      usecases: [],
      invariants: [],
      changeRisk: 'low',
      lastAnalyzed: new Date().toISOString(),
      source: 'parsed',
    })

    // Edge points to nonexistent B
    store.upsertEdge({
      from: 'file:src/a.ts',
      to: 'file:src/deleted_b.ts',
      kind: 'imports',
      source: 'parsed',
      resolved: false,
    })

    const service = new GraphRepairService(TEST_ROOT, store)
    const issues = service.detectIssues()
    expect(issues.length).toBeGreaterThanOrEqual(1)
    expect(issues[0].type).toBe('dangling_edge')

    // Dry run preview
    const dryRun = service.repair({ dryRun: true })
    expect(dryRun.prunedEdges).toBe(1)
    expect(store.getEdges()).toHaveLength(1)

    // Active repair
    const report = service.repair()
    expect(report.state).toBe('repaired')
    expect(report.prunedEdges).toBe(1)
    expect(store.getEdges()).toHaveLength(0) // dangling edge was pruned!
  })

  it('computes temporal graph diffs across revisions', () => {
    const store = new JsonlStore(TEST_ROOT)

    // Record revision 1
    store.appendRevision({
      id: 'rev-001',
      gitCommit: 'abc1',
      timestamp: new Date().toISOString(),
      changedNodeCount: 1,
    })
    store.appendChange({
      revisionId: 'rev-001',
      nodeId: 'file:src/initial.ts',
      action: 'added',
      kind: 'file',
    })

    // Record revision 2
    store.appendRevision({
      id: 'rev-002',
      gitCommit: 'abc2',
      timestamp: new Date().toISOString(),
      changedNodeCount: 2,
    })
    store.appendChange({
      revisionId: 'rev-002',
      nodeId: 'file:src/service.ts',
      action: 'added',
      kind: 'file',
    })
    store.appendChange({
      revisionId: 'rev-002',
      nodeId: 'file:src/initial.ts->file:src/service.ts->imports',
      action: 'added',
      kind: 'imports',
    })

    const engine = new GraphDiffEngine(TEST_ROOT, store)
    const diff = engine.diff('rev-001', 'rev-002')

    expect(diff.fromRevision).toBe('rev-001')
    expect(diff.toRevision).toBe('rev-002')
    expect(diff.addedNodes).toHaveLength(1)
    expect(diff.addedNodes[0].id).toBe('file:src/service.ts')
    expect(diff.addedEdges).toHaveLength(1)
    expect(diff.addedEdges[0].from).toBe('file:src/initial.ts')
    expect(diff.addedEdges[0].to).toBe('file:src/service.ts')
  })
})
