import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import * as os from 'os'
import { JsonlStore, ArchitectureCorrelationService, createDeployedEvidence, createObservedEvidence } from '../packages/dictionary/src'

describe('Architecture Correlation and Drift Engine (v1.2 § 7)', () => {
  let tmpDir: string
  let store: JsonlStore
  let service: ArchitectureCorrelationService

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'esc-drift-test-'))
    fs.mkdirSync(path.join(tmpDir, '.esc'), { recursive: true })
    store = new JsonlStore(tmpDir)
    service = new ArchitectureCorrelationService(store)
  })

  afterEach(() => {
    if (fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it('detects DECLARED_NOT_DEPLOYED for routes with no deployment records', () => {
    store.upsertNode({
      id: 'endpoint:GET:/api/v1/users',
      kind: 'endpoint',
      protocol: 'rest',
      method: 'GET',
      path: '/api/v1/users',
      source: 'parsed',
    })

    const report = service.detectDrift({ environment: 'production' })
    expect(report.totalDrifts).toBe(1)
    expect(report.summary.declaredNotDeployed).toBe(1)
    expect(report.drifts[0].kind).toBe('DECLARED_NOT_DEPLOYED')
    expect(report.drifts[0].nodeId).toBe('endpoint:GET:/api/v1/users')
  })

  it('reports synchronized when declared, deployed, and observed align', () => {
    const epId = 'endpoint:POST:/api/v1/checkout'
    store.upsertNode({
      id: epId,
      kind: 'endpoint',
      protocol: 'rest',
      method: 'POST',
      path: '/api/v1/checkout',
      source: 'parsed',
    })

    service.ingestEvidence(
      epId,
      createDeployedEvidence({
        environment: 'production',
        releaseId: 'v1.4.2',
      })
    )

    service.ingestEvidence(
      epId,
      createObservedEvidence({
        environment: 'production',
        traceId: 'tr-12345',
      })
    )

    const correlation = service.correlate(epId, 'production')
    expect(correlation.status).toBe('synchronized')
    expect(correlation.layers.declared).toBe(true)
    expect(correlation.layers.deployed).toBe(true)
    expect(correlation.layers.observed).toBe(true)

    const report = service.detectDrift({ environment: 'production' })
    expect(report.totalDrifts).toBe(0)
  })

  it('detects DEPLOYED_NOT_DECLARED (shadow deployment)', () => {
    service.ingestEvidence(
      'workload:rogue-crypto-miner',
      createDeployedEvidence({
        environment: 'production',
        releaseId: 'unknown',
      })
    )

    const report = service.detectDrift({ environment: 'production' })
    const shadowDrift = report.drifts.find((d) => d.kind === 'DEPLOYED_NOT_DECLARED')
    expect(shadowDrift).toBeDefined()
    expect(shadowDrift?.nodeId).toBe('workload:rogue-crypto-miner')
    expect(shadowDrift?.severity).toBe('high')
  })

  it('detects OBSERVED_NOT_DECLARED (shadow API traffic)', () => {
    service.ingestEvidence(
      'endpoint:GET:/api/internal/debug-dump',
      createObservedEvidence({
        environment: 'production',
        traceId: 'trace-leak-01',
      })
    )

    const report = service.detectDrift({ environment: 'production' })
    const obsDrift = report.drifts.find((d) => d.kind === 'OBSERVED_NOT_DECLARED')
    expect(obsDrift).toBeDefined()
    expect(obsDrift?.nodeId).toBe('endpoint:GET:/api/internal/debug-dump')
    expect(obsDrift?.severity).toBe('high')
  })

  it('detects SCHEMA_DRIFT when live database columns differ from code', () => {
    const tableId = 'table:customers'
    store.upsertNode({
      id: tableId,
      kind: 'table',
      name: 'customers',
      columns: ['id', 'email', 'name'],
      source: 'parsed',
    })

    // Observed schema has an un-migrated column 'loyalty_points'
    service.ingestEvidence(tableId, {
      kind: 'runtime',
      file: 'db:production:customers',
      realityLayer: 'observed',
      confidence: 1.0,
      provenance: 'observed',
      environment: 'production',
      metadata: {
        columns: ['id', 'email', 'name', 'loyalty_points'],
      },
    })

    const report = service.detectDrift({ environment: 'production' })
    const schemaDrift = report.drifts.find((d) => d.kind === 'SCHEMA_DRIFT')
    expect(schemaDrift).toBeDefined()
    expect(schemaDrift?.message).toContain('loyalty_points')
    expect(schemaDrift?.severity).toBe('high')
  })
})
