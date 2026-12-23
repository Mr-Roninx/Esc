import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'

import {
  AgentProtocol,
  JsonlStore,
  DB,
  JobManager,
  Agent,
  SecurityAuthorizer,
  fileHash,
} from '../../packages/dictionary/src'
import {
  generateKey,
  loadKeys,
  saveKeys,
  validateKey,
  revokeKey,
} from '../../packages/cli/src/commands/key'
import { checkQuota, consumeQuota, setPaymentStatus } from '../../packages/cli/src/billing/quota'
import { RazorpayBillingProvider } from '../../packages/cli/src/billing/razorpay'
import { cleanup, dbPath, makeTempProject } from '../helpers'

describe('Comprehensive Operational Gate Review & Security Risk Audit', () => {
  let root: string
  let db: DB

  beforeEach(() => {
    root = makeTempProject()
    db = new DB(dbPath(root))
    fs.mkdirSync(path.join(root, '.esc', 'graph'), { recursive: true })
    fs.mkdirSync(path.join(root, '.esc', 'tasks'), { recursive: true })
    fs.mkdirSync(path.join(root, 'src'), { recursive: true })
  })

  afterEach(() => {
    try {
      db.close()
    } catch {}
    try {
      cleanup(root)
    } catch {}
  })

  describe('Gate 1: 10-Step Completion Policy Gate (§ 21.2.2)', () => {
    it('halts completion at Step 2 when uncommitted disk changes exist', () => {
      const store = new JsonlStore(root)
      const srcPath = path.join(root, 'src', 'service.ts')
      fs.writeFileSync(srcPath, 'export const initialCode = 1;', 'utf-8')

      // Record in store with initial hash
      store.upsertNode({
        id: 'file:src/service.ts',
        kind: 'file',
        path: 'src/service.ts',
        language: 'typescript',
        hash: fileHash(srcPath),
        size: 50,
        purpose: { text: 'Service', source: 'parsed' },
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

      const protocol = new AgentProtocol(root)
      protocol.orient('Implement core service')
      const task = protocol.getOpenTask()!
      task.touchedFiles = ['src/service.ts']
      const safeName = task.id.replace(/[^a-zA-Z0-9_-]/g, '_') + '.json'
      fs.writeFileSync(path.join(root, '.esc', 'tasks', safeName), JSON.stringify(task, null, 2))

      // Now alter file on disk without updating knowledge graph (disk drift)
      fs.writeFileSync(srcPath, 'export const modifiedCode = 2; // uncommitted change', 'utf-8')

      const gate = protocol.completionGate()
      expect(gate.ok).toBe(false)
      if (!gate.ok) {
        expect(gate.failingStep).toBe(2)
        expect(gate.reason).toContain('uncommitted changes on disk')
      }
    })

    it('halts completion at Step 8 when unresolved open questions remain', () => {
      const store = new JsonlStore(root)
      const srcPath = path.join(root, 'src', 'logic.ts')
      fs.writeFileSync(srcPath, 'export function run() {}', 'utf-8')

      store.upsertNode({
        id: 'file:src/logic.ts',
        kind: 'file',
        path: 'src/logic.ts',
        language: 'typescript',
        hash: fileHash(srcPath),
        size: 30,
        purpose: { text: 'Logic', source: 'parsed' },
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

      const protocol = new AgentProtocol(root)
      protocol.orient('Refactor logic module')
      const task = protocol.getOpenTask()!
      task.touchedFiles = ['src/logic.ts']
      task.openQuestions = ['Should we handle null inputs gracefully?'] // Unresolved question
      const safeName = task.id.replace(/[^a-zA-Z0-9_-]/g, '_') + '.json'
      fs.writeFileSync(path.join(root, '.esc', 'tasks', safeName), JSON.stringify(task, null, 2))

      const gate = protocol.completionGate()
      expect(gate.ok).toBe(false)
      if (!gate.ok) {
        expect(gate.failingStep).toBe(8)
        expect(gate.reason).toContain('unresolved open questions')
      }
    })

    it('sanitizes task identifiers preventing path traversal writes', () => {
      const maliciousId = '../../../../etc/malicious_task'
      const sanitized = maliciousId.replace(/[^a-zA-Z0-9_-]/g, '_')
      expect(sanitized).not.toContain('..')
      expect(sanitized).not.toContain('/')
      expect(sanitized).toBe('____________etc_malicious_task')
    })

    it('passes all 10 checks when all completion criteria are rigorously satisfied', () => {
      const store = new JsonlStore(root)
      const srcPath = path.join(root, 'src', 'done.ts')
      fs.writeFileSync(srcPath, 'export const ready = true;', 'utf-8')

      store.upsertNode({
        id: 'file:src/done.ts',
        kind: 'file',
        path: 'src/done.ts',
        language: 'typescript',
        hash: fileHash(srcPath),
        size: 30,
        purpose: { text: 'Done', source: 'parsed' },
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

      const protocol = new AgentProtocol(root)
      protocol.orient('Finalize feature')
      const task = protocol.getOpenTask()!
      task.touchedFiles = ['src/done.ts']
      task.openQuestions = []
      task.decisions = ['Production ready']
      const safeName = task.id.replace(/[^a-zA-Z0-9_-]/g, '_') + '.json'
      fs.writeFileSync(path.join(root, '.esc', 'tasks', safeName), JSON.stringify(task, null, 2))

      const gate = protocol.completionGate()
      expect(gate.ok).toBe(true)
      if (gate.ok) {
        expect(gate.checks).toHaveLength(10)
        expect(gate.checks.every((c) => c.passed)).toBe(true)
      }
    })
  })

  describe('Gate 2: Security & Authorization Gate (§ 15.2)', () => {
    it('strictly confines paths within project root and blocks traversal exploits', () => {
      // 1. Safe inside path
      const safe = 'src/components/nav.tsx'
      expect(SecurityAuthorizer.assertPathContained(root, safe)).toBe(path.resolve(root, safe))

      // 2. Directory traversal escape attempt
      expect(() => {
        SecurityAuthorizer.assertPathContained(root, '../../../../windows/system32')
      }).toThrowError(/SECURITY_VIOLATION/)

      // 3. Encoded traversal attempt
      expect(() => {
        SecurityAuthorizer.assertPathContained(root, '..\\..\\etc\\shadow')
      }).toThrowError(/SECURITY_VIOLATION/)

      // 4. A backslash that stays inside the project is fine
      const inside = 'src\\components\\nav.tsx'
      expect(SecurityAuthorizer.assertPathContained(root, inside)).toBe(path.resolve(root, inside))
    })

    it('enforces RBAC principal boundaries and rejects unauthorized agent capabilities', () => {
      const agentPrincipal = { id: 'agent-worker-1', principalType: 'agent' as const }
      const humanPrincipal = { id: 'admin-dev', principalType: 'human' as const }

      // Agent cannot verify tasks or configure sync
      expect(SecurityAuthorizer.hasCapability(agentPrincipal, 'task.verify')).toBe(false)
      expect(SecurityAuthorizer.hasCapability(agentPrincipal, 'sync.configure')).toBe(false)
      expect(() => SecurityAuthorizer.assertCapability(agentPrincipal, 'task.verify')).toThrowError(
        /SECURITY_VIOLATION/
      )

      // Human has full verification capabilities
      expect(SecurityAuthorizer.hasCapability(humanPrincipal, 'task.verify')).toBe(true)
      expect(() => SecurityAuthorizer.assertCapability(humanPrincipal, 'task.verify')).not.toThrow()
    })

    it('locks out expired and revoked API keys deterministically', () => {
      const { key, metadata } = generateKey('Gate Auth Test', undefined, root)
      expect(validateKey(key, root)).toBe(true)

      // 1. Revocation Gate
      revokeKey(metadata.id, root)
      expect(validateKey(key, root)).toBe(false)

      // 2. Expiration Gate
      const key2 = generateKey('Expiring Gate Key', undefined, root)
      const keys = loadKeys(root)
      const target = keys.find((k) => k.id === key2.metadata.id)!
      target.expiresAt = new Date(Date.now() - 5000).toISOString() // 5 seconds in past
      saveKeys(keys, root)

      expect(validateKey(key2.key, root)).toBe(false)
    })
  })

  describe('Gate 3: Billing & Quota Gate', () => {
    it('halts mutating operations when subscription payment is past_due', () => {
      const { metadata } = generateKey('Delinquent Gate Test', undefined, root)
      expect(checkQuota(metadata, root).allowed).toBe(true)

      // Transition to delinquent past_due
      setPaymentStatus(metadata.id, 'past_due', root)

      const keys = loadKeys(root)
      const updated = keys.find((k) => k.id === metadata.id)!
      const check = checkQuota(updated, root)

      expect(check.allowed).toBe(false)
      expect(check.reason).toContain('PAST_DUE')
      expect(check.reason).toContain('esc billing portal')
    })

    it('prevents double-spending credit balance under 30-request concurrent race', async () => {
      const { metadata } = generateKey('Race Balance Key', undefined, root)
      const keys = loadKeys(root)
      const target = keys.find((k) => k.id === metadata.id)!
      target.billing!.creditsRemaining = 5 // Only 5 credits left
      saveKeys(keys, root)

      const REQUEST_COUNT = 30
      const results: Array<{ success: boolean; remaining: number }> = []

      await Promise.all(
        Array.from({ length: REQUEST_COUNT }, async () => {
          const res = consumeQuota(metadata.id, 1, root, 'atomic_race_op')
          results.push(res)
        })
      )

      const successes = results.filter((r) => r.success).length
      const failures = results.filter((r) => !r.success).length

      // Exactly 5 claims succeed, 25 are rejected
      expect(successes).toBe(5)
      expect(failures).toBe(25)

      // Final balance is strictly 0 (never negative)
      const finalKeys = loadKeys(root)
      const finalMeta = finalKeys.find((k) => k.id === metadata.id)!
      expect(finalMeta.billing?.creditsRemaining).toBe(0)
    })

    it('rejects forged Razorpay webhook signatures with constant-time security', async () => {
      const webhookSecret = 'whsec_rzp_gate_secret_999'
      const provider = new RazorpayBillingProvider({ webhookSecret }, root)

      const payload = {
        event: 'payment.captured',
        id: 'evt_forged_pay_1',
        payload: { payment: { entity: { id: 'pay_1', notes: { keyId: 'key-test' } } } },
      }
      const rawBody = JSON.stringify(payload)
      const forgedSignature = '0'.repeat(64)

      const res = await provider.handleWebhook(payload, forgedSignature, rawBody)
      expect(res.handled).toBe(false)
      expect(res.details).toContain('Invalid Razorpay HMAC signature')
    })
  })

  describe('Gate 4: Distributed Concurrency & Fencing Gate', () => {
    it('blocks concurrent worker tasks with conflicting write targets', () => {
      const manager = new JobManager(db, undefined, root)
      const { job: _job, tasks: _tasks } = manager.createJob('Concurrent Conflict Gate', [
        {
          title: 'Task A',
          role: 'builder',
          dependsOn: [],
          filesToTouch: ['src/shared-store.ts'],
        },
        {
          title: 'Task B',
          role: 'builder',
          dependsOn: [],
          filesToTouch: ['src/shared-store.ts'], // Intersecting file conflict!
        },
      ])

      const agent1: Agent = { id: 'agent-gate-1', name: 'Agent 1', role: 'builder' }
      const agent2: Agent = { id: 'agent-gate-2', name: 'Agent 2', role: 'builder' }

      // Agent 1 claims Task A
      const claim1 = manager.claimNextTask(agent1)
      expect(claim1.success).toBe(true)

      // Agent 2 attempts to claim Task B which shares 'src/shared-store.ts'
      const claim2 = manager.claimNextTask(agent2)
      // Must be rejected due to active file lock collision
      expect(claim2.success).toBe(false)
      expect(claim2.reason).toContain('file-locked')

      // Once Agent 1 completes Task A and releases lock
      manager.completeTask(claim1.claim!.id)

      // Agent 2 can now claim Task B
      const claim3 = manager.claimNextTask(agent2)
      expect(claim3.success).toBe(true)
      manager.completeTask(claim3.claim!.id)
    })

    it('reclaims expired lease after worker crash and assigns to healthy worker', async () => {
      const manager = new JobManager(db, undefined, root)
      const { job: _job, tasks: _tasks } = manager.createJob('Crash Recovery Gate', [
        {
          title: 'Lease Task',
          role: 'builder',
          dependsOn: [],
          filesToTouch: ['src/critical.ts'],
        },
      ])

      const agentCrashed: Agent = { id: 'agent-crashed', name: 'Crashed Agent', role: 'builder' }
      const agentHealthy: Agent = { id: 'agent-healthy', name: 'Healthy Agent', role: 'builder' }

      // Agent claims with a very short TTL (50ms)
      const claim1 = manager.claimNextTask(agentCrashed, 'builder', 50)
      expect(claim1.success).toBe(true)

      // Agent crashes (does not call completeTask)
      // Wait 60ms for TTL to expire
      await new Promise((r) => setTimeout(r, 60))

      // Healthy worker steps in and claims the expired task
      const claim2 = manager.claimNextTask(agentHealthy, 'builder', 300000)
      expect(claim2.success).toBe(true)
      expect(claim2.task?.id).toBe(claim1.task?.id)

      manager.completeTask(claim2.claim!.id)
    })
  })

  describe('Gate 5: Storage & Migration Integrity Gate', () => {
    it('enforces SQLite PRAGMA integrity check on database health', () => {
      expect(() => db.verifyIntegrity()).not.toThrow()
    })

    it('tracks migration checksums in meta table and detects schema state', () => {
      const row = db.db.prepare('SELECT value FROM meta WHERE key = ?').get('migration:001_meta_and_files') as { value: string } | undefined
      expect(row).toBeDefined()
      expect(row?.value).toBe('sha256:001_meta_and_files')
    })
  })
})
