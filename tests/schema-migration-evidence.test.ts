import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import { SchemaMigrator, JsonlStore, createStaticEvidence, createTestEvidence, createRuntimeEvidence, validateEvidenceItem, isTesting, isArchitecture, isEventDriven, isTemporal, isTestNode, isArchitectureRuleNode, isRuntimeObservationNode } from '@esc/dictionary'

const TEST_ROOT = path.resolve(__dirname, '../.tmp-migration-test')

function cleanup(dir: string): void {
  if (fs.existsSync(dir)) {
    try {
      fs.rmSync(dir, { recursive: true, force: true })
    } catch {
      // ignore
    }
  }
}

describe('Phase 1: Evidence & Schema Migrations', () => {
  beforeEach(() => {
    cleanup(TEST_ROOT)
    fs.mkdirSync(path.join(TEST_ROOT, '.esc', 'graph'), { recursive: true })
  })

  afterEach(() => {
    cleanup(TEST_ROOT)
  })

  it('validates structured evidence items and helpers correctly', () => {
    const staticEv = createStaticEvidence({
      file: 'src/api/auth.ts',
      lineStart: 10,
      lineEnd: 25,
      contentHash: 'abc1234',
      parser: 'typescript@5.0',
    })
    expect(staticEv.kind).toBe('static')
    expect(staticEv.provenance).toBe('parsed')
    expect(staticEv.verification).toBe('source_verified')
    expect(validateEvidenceItem(staticEv)).toHaveLength(0)

    const testEv = createTestEvidence({
      file: 'tests/auth.test.ts',
      testName: 'login should issue jwt',
      passed: true,
    })
    expect(testEv.kind).toBe('test')
    expect(testEv.provenance).toBe('test')
    expect(validateEvidenceItem(testEv)).toHaveLength(0)

    const runtimeEv = createRuntimeEvidence({
      traceId: 'trace-991',
      caller: 'service:auth',
      callee: 'db:users',
    })
    expect(runtimeEv.kind).toBe('runtime')
    expect(runtimeEv.provenance).toBe('runtime')
    expect(validateEvidenceItem(runtimeEv)).toHaveLength(0)

    const invalidEv: any = { file: '', kind: '' }
    expect(validateEvidenceItem(invalidEv).length).toBeGreaterThan(0)
  })

  it('verifies v1.1 edge and node classification guards', () => {
    expect(isTesting('tests')).toBe(true)
    expect(isTesting('covers')).toBe(true)
    expect(isTesting('validates')).toBe(true)
    expect(isTesting('imports')).toBe(false)

    expect(isArchitecture('constrained_by')).toBe(true)
    expect(isArchitecture('violates')).toBe(true)
    expect(isArchitecture('calls')).toBe(false)

    expect(isEventDriven('publishes')).toBe(true)
    expect(isEventDriven('subscribes_to')).toBe(true)
    expect(isEventDriven('handles')).toBe(true)

    expect(isTemporal('introduced_by')).toBe(true)
    expect(isTemporal('changed_by')).toBe(true)
    expect(isTemporal('supersedes')).toBe(true)

    expect(
      isTestNode({
        id: 'test:1',
        kind: 'test',
        file: 'tests/a.ts',
        testFramework: 'vitest',
        testName: 'a',
        status: 'passed',
        source: 'test',
      })
    ).toBe(true)

    expect(
      isArchitectureRuleNode({
        id: 'rule:no-db-in-ui',
        kind: 'rule',
        ruleId: 'no-db-in-ui',
        severity: 'error',
        title: 'No DB in UI',
        description: 'UI components cannot access database directly',
        patternType: 'layer_matrix',
        spec: {},
        source: 'declared',
      })
    ).toBe(true)

    expect(
      isRuntimeObservationNode({
        id: 'obs:1',
        kind: 'observation',
        traceId: 'tr-1',
        caller: 'app',
        callee: 'db',
        observedAt: '2026-11-23T00:00:00Z',
        environment: 'prod',
        source: 'runtime',
      })
    ).toBe(true)
  })

  it('migrates a v1.0 store to v2.0 with automatic backup and evidence backfill', async () => {
    // 1. Simulate v1.0 project state
    const projectJson = {
      schemaVersion: 1,
      name: 'test-app',
      escVersion: '1.0.0',
    }
    fs.writeFileSync(path.join(TEST_ROOT, '.esc', 'project.json'), JSON.stringify(projectJson), 'utf-8')

    // Create legacy edges without evidence
    const edges = [
      { from: 'file:src/auth.ts', to: 'file:src/db.ts', kind: 'imports', source: 'parsed', resolved: true },
      { from: 'file:src/server.ts', to: 'route:GET:/health', kind: 'exposes', source: 'parsed', resolved: true },
    ]
    fs.writeFileSync(
      path.join(TEST_ROOT, '.esc', 'graph', 'edges.jsonl'),
      edges.map((e) => JSON.stringify(e)).join('\n') + '\n',
      'utf-8'
    )

    // Check migration status
    const status = SchemaMigrator.canMigrate(TEST_ROOT)
    expect(status.canMigrate).toBe(true)
    expect(status.currentVersion).toBe(1)
    expect(status.targetVersion).toBe(SchemaMigrator.CURRENT_SCHEMA_VERSION)

    // Run dry-run
    const dryRun = await SchemaMigrator.migrate(TEST_ROOT, { dryRun: true })
    expect(dryRun.success).toBe(true)
    expect(dryRun.changesCount).toBeGreaterThanOrEqual(6)

    // Run real migration
    const result = await SchemaMigrator.migrate(TEST_ROOT)
    expect(result.success).toBe(true)
    expect(result.fromVersion).toBe(1)
    expect(result.toVersion).toBe(SchemaMigrator.CURRENT_SCHEMA_VERSION)
    expect(result.backupPath).toBeDefined()
    expect(fs.existsSync(result.backupPath!)).toBe(true)

    // Verify backup contains original files
    expect(fs.existsSync(path.join(result.backupPath!, 'graph', 'edges.jsonl'))).toBe(true)
    expect(fs.existsSync(path.join(result.backupPath!, 'project.json'))).toBe(true)

    // Verify new jsonl files exist
    expect(fs.existsSync(path.join(TEST_ROOT, '.esc', 'graph', 'tests.jsonl'))).toBe(true)
    expect(fs.existsSync(path.join(TEST_ROOT, '.esc', 'graph', 'rules.jsonl'))).toBe(true)
    expect(fs.existsSync(path.join(TEST_ROOT, '.esc', 'graph', 'observations.jsonl'))).toBe(true)
    expect(fs.existsSync(path.join(TEST_ROOT, '.esc', 'graph', 'nodes.jsonl'))).toBe(true)

    // Verify project.json was bumped
    const updatedProject = JSON.parse(fs.readFileSync(path.join(TEST_ROOT, '.esc', 'project.json'), 'utf-8'))
    expect(updatedProject.schemaVersion).toBe(SchemaMigrator.CURRENT_SCHEMA_VERSION)
    expect(updatedProject.escVersion).toBe('1.3.0')

    // Verify edges have evidence backfilled
    const store = new JsonlStore(TEST_ROOT)
    const migratedEdges = store.getEdges()
    expect(migratedEdges).toHaveLength(2)
    for (const e of migratedEdges) {
      expect(e.evidence).toBeDefined()
      expect(e.evidence!.length).toBeGreaterThan(0)
      expect(e.evidence![0].file).toBeDefined()
      expect(e.verification).toBe('source_verified')
    }

    // Verify status says already up to date
    const checkAfter = SchemaMigrator.canMigrate(TEST_ROOT)
    expect(checkAfter.canMigrate).toBe(false)
  })
})
