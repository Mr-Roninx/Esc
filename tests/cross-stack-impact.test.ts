import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import * as os from 'os'
import {
  JsonlStore,
  CrossStackImpactAnalyzer,
  TaskAwareRetriever,
} from '../packages/dictionary/src'

describe('Cross-Stack 6-Class Impact Analysis & Retrieval (v1.2 § 9, § 10)', () => {
  let tmpDir: string
  let store: JsonlStore

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'esc-impact-test-'))
    fs.mkdirSync(path.join(tmpDir, '.esc'), { recursive: true })
    store = new JsonlStore(tmpDir)
  })

  afterEach(() => {
    if (fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it('classifies impact across all 6 classes: direct_code, contract, data, infrastructure, operational, verification', () => {
    // 1. Setup multi-tier graph
    // Component -> Endpoint -> Table -> Migration
    // Endpoint -> Workload
    // Endpoint -> SLO
    // Endpoint -> Test

    store.upsertNode({
      id: 'component:UserProfile',
      kind: 'component',
      name: 'UserProfile',
      file: 'src/components/UserProfile.tsx',
      framework: 'react',
      source: 'parsed',
    })

    store.upsertNode({
      id: 'endpoint:GET:/api/users',
      kind: 'endpoint',
      protocol: 'rest',
      method: 'GET',
      path: '/api/users',
      source: 'parsed',
    })

    store.upsertNode({
      id: 'table:users',
      kind: 'table',
      name: 'users',
      columns: ['id', 'email'],
      source: 'parsed',
    })

    store.upsertNode({
      id: 'migration:001_create_users',
      kind: 'migration',
      name: '001_create_users',
      version: '001',
      source: 'parsed',
    })

    store.upsertNode({
      id: 'workload:user-service-pod',
      kind: 'workload',
      workloadKind: 'deployment',
      name: 'user-service-pod',
      source: 'parsed',
    })

    store.upsertNode({
      id: 'slo:user_endpoint_latency',
      kind: 'slo',
      name: 'user_endpoint_latency',
      targetRatio: 0.99,
      service: 'user-service',
      window: '30d',
      source: 'parsed',
    })

    store.upsertNode({
      id: 'test:users_api_spec',
      kind: 'test',
      testName: 'users api spec',
      testFramework: 'vitest',
      file: 'tests/users.spec.ts',
      status: 'passed',
      source: 'parsed',
    })

    // Edges
    store.upsertEdge({
      from: 'component:UserProfile',
      to: 'endpoint:GET:/api/users',
      kind: 'invokes',
      source: 'parsed',
      resolved: true,
    })

    store.upsertEdge({
      from: 'endpoint:GET:/api/users',
      to: 'table:users',
      kind: 'queries',
      source: 'parsed',
      resolved: true,
    })

    store.upsertEdge({
      from: 'migration:001_create_users',
      to: 'table:users',
      kind: 'migrates',
      source: 'parsed',
      resolved: true,
    })

    store.upsertEdge({
      from: 'workload:user-service-pod',
      to: 'endpoint:GET:/api/users',
      kind: 'runs_on',
      source: 'parsed',
      resolved: true,
    })

    store.upsertEdge({
      from: 'slo:user_endpoint_latency',
      to: 'endpoint:GET:/api/users',
      kind: 'monitored_by',
      source: 'parsed',
      resolved: true,
    })

    store.upsertEdge({
      from: 'test:users_api_spec',
      to: 'endpoint:GET:/api/users',
      kind: 'tests',
      source: 'parsed',
      resolved: true,
    })

    const analyzer = new CrossStackImpactAnalyzer(store)
    const report = analyzer.analyze('table:users')

    expect(report.totalImpacted).toBeGreaterThanOrEqual(5)
    expect(report.summary.data).toBeGreaterThanOrEqual(1) // migration
    expect(report.summary.contract).toBeGreaterThanOrEqual(1) // endpoint
    expect(report.summary.direct_code).toBeGreaterThanOrEqual(1) // component
    expect(report.summary.infrastructure).toBeGreaterThanOrEqual(1) // workload
    expect(report.summary.operational).toBeGreaterThanOrEqual(1) // slo
    expect(report.summary.verification).toBeGreaterThanOrEqual(1) // test

    expect(report.recommendedTests).toContain('test:users_api_spec')
    expect(report.risks.length).toBeGreaterThan(0)
  })

  it('retrieves context bounded by domain filter and populates domain scope', () => {
    store.upsertNode({
      id: 'component:Navbar',
      kind: 'component',
      name: 'Navbar',
      file: 'src/Navbar.tsx',
      framework: 'react',
      source: 'parsed',
    })

    store.upsertNode({
      id: 'table:products',
      kind: 'table',
      name: 'products',
      columns: ['id', 'price'],
      source: 'parsed',
    })

    const retriever = new TaskAwareRetriever(tmpDir, store)

    // Retrieval filtering only for database domain
    const dbOnly = retriever.retrieve('products query', { domains: ['database'] })
    expect(dbOnly.schema_version).toBe('1.2')
    expect(dbOnly.scope?.domains).toContain('database')
    const hasComponent = dbOnly.items.some((i) => i.node_id === 'component:Navbar')
    expect(hasComponent).toBe(false)
  })
})
