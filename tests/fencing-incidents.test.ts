import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import * as os from 'os'
import {
  JsonlStore,
  ConcurrencyManager,
  IncidentTracker,
} from '../packages/dictionary/src'

describe('Multi-Agent Fencing Tokens & Incident Intelligence (v1.2 § 12, § 13)', () => {
  let tmpDir: string
  let store: JsonlStore

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'esc-fencing-test-'))
    fs.mkdirSync(path.join(tmpDir, '.esc'), { recursive: true })
    store = new JsonlStore(tmpDir)
  })

  afterEach(() => {
    if (fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  describe('ConcurrencyManager Fencing Tokens', () => {
    it('issues monotonically increasing fencing tokens on lease acquisition', () => {
      const mgr = new ConcurrencyManager(tmpDir)

      const lease1 = mgr.acquireLease({
        agentId: 'agent-alpha',
        sessionId: 'sess-1',
        resourcePath: 'src/services/billing.ts',
        ttlSeconds: 60,
      })

      expect(lease1.success).toBe(true)
      expect(lease1.lease?.fencingToken).toBeDefined()
      const token1 = lease1.lease!.fencingToken

      expect(mgr.verifyFencingToken('src/services/billing.ts', token1)).toBe(true)
      expect(mgr.verifyFencingToken('src/services/billing.ts', token1 + 999)).toBe(false)

      // Release lease 1
      mgr.releaseLease('agent-alpha', 'src/services/billing.ts', token1)

      // Acquire lease 2 by another agent
      const lease2 = mgr.acquireLease({
        agentId: 'agent-beta',
        sessionId: 'sess-2',
        resourcePath: 'src/services/billing.ts',
        ttlSeconds: 60,
      })

      expect(lease2.success).toBe(true)
      const token2 = lease2.lease!.fencingToken
      expect(token2).toBeGreaterThan(token1)

      // Old agent alpha trying to renew with old token is rejected
      const renewAttempt = mgr.renewLease({
        agentId: 'agent-alpha',
        resourcePath: 'src/services/billing.ts',
        fencingToken: token1,
      })
      expect(renewAttempt.success).toBe(false)
      expect(renewAttempt.message).toContain('Fencing token')

      // Detailed checkFencingToken diagnostics
      const checkValid = mgr.checkFencingToken('src/services/billing.ts', token2)
      expect(checkValid.valid).toBe(true)
      expect(checkValid.reason).toBe('VALID')
      expect(checkValid.activeToken).toBe(token2)

      const checkMismatch = mgr.checkFencingToken('src/services/billing.ts', token1)
      expect(checkMismatch.valid).toBe(false)
      expect(checkMismatch.reason).toBe('TOKEN_MISMATCH')

      const checkNotFound = mgr.checkFencingToken('non/existent/file.ts', 1)
      expect(checkNotFound.valid).toBe(false)
      expect(checkNotFound.reason).toBe('LEASE_NOT_FOUND')
    })
  })

  describe('IncidentTracker', () => {
    it('declares, correlates, mitigates, and resolves incidents', () => {
      const tracker = new IncidentTracker(store, tmpDir)

      // Setup service and route nodes in store
      store.upsertNode({
        id: 'service:payments',
        kind: 'service',
        name: 'payments',
        source: 'parsed',
      })

      store.upsertNode({
        id: 'route:POST:/api/charge',
        kind: 'route',
        method: 'POST',
        path: '/api/charge',
        handler: 'chargeHandler',
        source: 'parsed',
      })

      store.upsertEdge({
        from: 'service:payments',
        to: 'route:POST:/api/charge',
        kind: 'routes_to',
        source: 'parsed',
        resolved: true,
      })

      // Declare incident
      const inc = tracker.declareIncident({
        title: 'Payment Gateway 502 Outage',
        severity: 'critical',
        affectedServices: ['service:payments'],
        rootCauseCommit: 'c8f39a1',
      })

      expect(inc.id).toContain('incident:inc-')
      expect(inc.status).toBe('open')
      expect(inc.severity).toBe('critical')

      // List open incidents
      const openIncidents = tracker.listIncidents('open')
      expect(openIncidents.length).toBe(1)
      expect(openIncidents[0].id).toBe(inc.id)

      // Correlate incident
      const correlation = tracker.correlateIncident(inc.id)
      expect(correlation).toBeDefined()
      expect(correlation?.affectedServices.length).toBe(1)
      expect(correlation?.affectedServices[0].id).toBe('service:payments')
      expect(correlation?.impactedRoutes).toContain('route:POST:/api/charge')

      // Mitigate incident
      const mitigated = tracker.mitigateIncident(inc.id, 'Flipped feature flag to legacy provider')
      expect(mitigated?.status).toBe('mitigated')

      // Resolve incident
      const resolved = tracker.resolveIncident(inc.id, 'Upstream timeout resolved, verified 0 errors')
      expect(resolved?.status).toBe('resolved')

      expect(tracker.listIncidents('open').length).toBe(0)
      expect(tracker.listIncidents('resolved').length).toBe(1)
    })
  })
})
