import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import * as os from 'os'
import {
  AdapterRegistry,
  FrontendAdapter,
  DatabaseAdapter,
  ContractAdapter,
  DeliveryAdapter,
  RuntimeEvidenceInput,
} from '../packages/dictionary/src'

describe('Domain Adapters L3 Validation and L4 Runtime Observation (v1.3 § 11)', () => {
  let tmpDir: string

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'esc-adapter-l3-l4-'))
    fs.mkdirSync(path.join(tmpDir, '.esc'), { recursive: true })
  })

  afterEach(() => {
    if (fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it('declares all L0 through L4 capability levels across all four domain adapters', () => {
    const adapters = [
      new FrontendAdapter(),
      new DatabaseAdapter(),
      new ContractAdapter(),
      new DeliveryAdapter(),
    ]

    for (const adapter of adapters) {
      const caps = adapter.capabilities()
      expect(caps).toContain('L0_Discover')
      expect(caps).toContain('L1_Parse')
      expect(caps).toContain('L2_Resolve')
      expect(caps).toContain('L3_Validate')
      expect(caps).toContain('L4_Observe')
    }
  })

  describe('DeliveryAdapter L3 & L4', () => {
    it('detects unpinned Dockerfile base image during L3 validation', async () => {
      const adapter = new DeliveryAdapter()
      fs.writeFileSync(path.join(tmpDir, 'Dockerfile'), 'FROM node:latest\nWORKDIR /app\n')

      const validation = await adapter.validate!({ projectRoot: tmpDir })
      expect(validation.domain).toBe('delivery')
      expect(validation.issues.some((i) => i.code === 'DELIVERY_UNPINNED_IMAGE')).toBe(true)
    })

    it('ingests runtime deployment status and emits DeploymentNode with observed provenance in L4', async () => {
      const adapter = new DeliveryAdapter()
      const evidence: RuntimeEvidenceInput = {
        domain: 'delivery',
        environment: 'production',
        timestamp: new Date().toISOString(),
        source: 'k8s-pod-monitor',
        payload: {
          service: 'api-gateway',
          releaseId: 'rel-20261123-1',
          status: 'running',
        },
      }

      const res = await adapter.observe!(evidence, { projectRoot: tmpDir })
      expect(res.nodes.length).toBeGreaterThan(0)
      const deployNode = res.nodes[0] as any
      expect(deployNode.kind).toBe('deployment')
      expect(deployNode.source).toBe('runtime')
      expect(res.edges[0].evidence?.[0].provenance).toBe('observed')
    })
  })

  describe('DatabaseAdapter L3 & L4', () => {
    it('validates schema constraints in L3', async () => {
      const adapter = new DatabaseAdapter()
      const validation = await adapter.validate!({ projectRoot: tmpDir })
      expect(validation.domain).toBe('database')
      expect(validation.valid).toBe(true)
    })

    it('ingests live database connection pool telemetry into RuntimeObservationNode in L4', async () => {
      const adapter = new DatabaseAdapter()
      const evidence: RuntimeEvidenceInput = {
        domain: 'database',
        environment: 'staging',
        timestamp: new Date().toISOString(),
        source: 'pg-pool-stats',
        metrics: {
          latencyMs: 12.4,
          errorRate: 0.0,
        },
        payload: {
          table: 'users',
          traceId: 'trace-db-001',
        },
      }

      const res = await adapter.observe!(evidence, { projectRoot: tmpDir })
      expect(res.nodes.length).toBeGreaterThan(0)
      const obs = res.nodes[0] as any
      expect(obs.kind).toBe('observation')
      expect(obs.callee).toBe('table:users')
      expect(obs.latencyMs).toBe(12.4)
      expect(obs.source).toBe('runtime')
      expect(res.edges[0].evidence?.[0].provenance).toBe('observed')
    })
  })

  describe('ContractAdapter L3 & L4', () => {
    it('ingests HTTP gateway access logs into RuntimeObservationNode in L4', async () => {
      const adapter = new ContractAdapter()
      const evidence: RuntimeEvidenceInput = {
        domain: 'contracts',
        environment: 'production',
        timestamp: new Date().toISOString(),
        source: 'kong-gateway',
        metrics: {
          latencyMs: 38.5,
        },
        payload: {
          method: 'POST',
          path: '/api/v1/checkout',
          statusCode: 201,
          caller: 'web-client',
        },
      }

      const res = await adapter.observe!(evidence, { projectRoot: tmpDir })
      expect(res.nodes.length).toBeGreaterThan(0)
      const obs = res.nodes[0] as any
      expect(obs.kind).toBe('observation')
      expect(obs.callee).toBe('endpoint:POST:/api/v1/checkout')
      expect(obs.statusCode).toBe(201)
      expect(obs.errorRate).toBe(0)
      expect(obs.source).toBe('runtime')
      expect(res.edges[0].evidence?.[0].provenance).toBe('observed')
    })
  })

  describe('FrontendAdapter L3 & L4', () => {
    it('ingests client-side Web Vitals telemetry in L4', async () => {
      const adapter = new FrontendAdapter()
      const evidence: RuntimeEvidenceInput = {
        domain: 'frontend',
        environment: 'production',
        timestamp: new Date().toISOString(),
        source: 'browser-web-vitals',
        metrics: {
          lcpMs: 240,
        },
        payload: {
          component: 'CheckoutView',
          hasError: false,
        },
      }

      const res = await adapter.observe!(evidence, { projectRoot: tmpDir })
      expect(res.nodes.length).toBeGreaterThan(0)
      const obs = res.nodes[0] as any
      expect(obs.kind).toBe('observation')
      expect(obs.callee).toBe('component:CheckoutView')
      expect(obs.latencyMs).toBe(240)
      expect(obs.source).toBe('runtime')
      expect(res.edges[0].evidence?.[0].provenance).toBe('observed')
    })
  })

  describe('AdapterRegistry Unified Operations', () => {
    it('executes validateAll across all registered adapters', async () => {
      const registry = new AdapterRegistry()
      const results = await registry.validateAll({ projectRoot: tmpDir })
      expect(results.length).toBe(4)
      const domains = results.map((r) => r.domain)
      expect(domains).toContain('frontend')
      expect(domains).toContain('database')
      expect(domains).toContain('contracts')
      expect(domains).toContain('delivery')
    })

    it('routes observeRuntime evidence to the appropriate domain adapter', async () => {
      const registry = new AdapterRegistry()
      const evidence: RuntimeEvidenceInput = {
        domain: 'contracts',
        environment: 'production',
        timestamp: new Date().toISOString(),
        source: 'api-gateway',
        payload: {
          method: 'GET',
          path: '/health',
          statusCode: 200,
        },
      }

      const res = await registry.observeRuntime(evidence, { projectRoot: tmpDir })
      expect(res.nodes.length).toBe(1)
      expect(res.nodes[0].kind).toBe('observation')
    })
  })
})
