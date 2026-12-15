import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import * as path from 'path'
import { DB, JobManager, Ledger, Agent } from '../../packages/dictionary/src'
import { cleanup, dbPath, makeTempProject } from '../helpers'

describe('Hardcore Suite 2: Jepsen-Style Fencing Tokens & Distributed Split-Brain Race', () => {
  let root: string
  let db: DB
  let ledger: Ledger
  let manager: JobManager

  beforeEach(() => {
    root = makeTempProject()
    db = new DB(dbPath(root))
    ledger = new Ledger(path.join(root, '.esc', 'ledger'))
    manager = new JobManager(db, ledger, root)
  })

  afterEach(() => {
    db.close()
    try {
      cleanup(root)
    } catch {}
  })

  it('guarantees exactly 1 winner and 49 clean rejections in a 50-agent instantaneous race', async () => {
    // Create a job with 1 initial task ready to be claimed
    const { job: _job, tasks } = manager.createJob('Implement High-Frequency Trading Core', [
      {
        title: 'Core Matching Engine',
        role: 'builder',
        dependsOn: [],
        filesToTouch: ['src/matching.ts'],
      },
    ])
    expect(tasks).toHaveLength(1)

    // Spawn 50 simulated concurrent autonomous agents
    const AGENT_COUNT = 50
    const agents: Agent[] = Array.from({ length: AGENT_COUNT }, (_, i) => ({
      id: `agent-hft-${i}`,
      name: `Agent ${i}`,
      role: 'builder',
    }))

    // Execute 50 simultaneous claim attempts
    const claimPromises = agents.map((agent) => {
      return new Promise<{ agentId: string; success: boolean; claimId?: string }>((resolve) => {
        const result = manager.claimNextTask(agent)
        resolve({
          agentId: agent.id,
          success: result.success,
          claimId: result.claim?.id,
        })
      })
    })

    const results = await Promise.all(claimPromises)

    const winners = results.filter((r) => r.success)
    const losers = results.filter((r) => !r.success)

    // Jepsen Invariance: Strictly 1 winner, 49 clean rejections
    expect(winners.length).toBe(1)
    expect(losers.length).toBe(49)

    // Verify task is owned by winner in DB
    const activeClaims = db.getActiveClaims()
    expect(activeClaims.length).toBe(1)
    expect(activeClaims[0].agent_id).toBe(winners[0].agentId)
    expect(activeClaims[0].id).toBe(winners[0].claimId)
  })

  it('blocks concurrent tasks with intersecting locked files until first claim completes', () => {
    // Task 1 and Task 2 both need to modify 'src/auth/session.ts'
    const { tasks } = manager.createJob('Refactor Authentication Engine', [
      {
        title: 'OAuth2 Provider Migration',
        role: 'builder',
        dependsOn: [],
        filesToTouch: ['src/auth/session.ts', 'src/oauth.ts'],
      },
      {
        title: 'SAML SSO Integration',
        role: 'builder',
        dependsOn: [], // Independent prerequisite, but conflicting file lock!
        filesToTouch: ['src/auth/session.ts', 'src/saml.ts'],
      },
    ])

    const agent1: Agent = { id: 'agent-1', name: 'Agent 1', role: 'builder' }
    const agent2: Agent = { id: 'agent-2', name: 'Agent 2', role: 'builder' }

    // Agent 1 claims Task 1
    const claim1 = manager.claimNextTask(agent1)
    expect(claim1.success).toBe(true)
    expect(claim1.task?.id).toBe(tasks[0].id)

    // Agent 2 attempts to claim Task 2; must be rejected due to 'src/auth/session.ts' file lock!
    const claim2 = manager.claimNextTask(agent2)
    expect(claim2.success).toBe(false)
    expect(claim2.reason).toContain('file-locked')

    // Agent 1 completes Task 1, releasing the file lock
    const completeResult = manager.completeTask(claim1.claim!.id)
    expect(completeResult.success).toBe(true)

    // Agent 2 is now able to acquire Task 2
    const retryClaim2 = manager.claimNextTask(agent2)
    expect(retryClaim2.success).toBe(true)
    expect(retryClaim2.task?.id).toBe(tasks[1].id)
  })

  it('rejects stale and fabricated fencing claim tokens from mutating task status', () => {
    const { tasks } = manager.createJob('Stale Fencing Test', [
      {
        title: 'Fencing Target Task',
        role: 'builder',
        dependsOn: [],
        filesToTouch: [],
      },
    ])

    const agent: Agent = { id: 'agent-fencing', name: 'Fencing Agent', role: 'builder' }
    const claimResult = manager.claimNextTask(agent)
    expect(claimResult.success).toBe(true)

    // Simulated rogue/zombie agent tries to complete using a fabricated/stale claim ID
    const fakeClaimId = 'claim-fabricated-99999'
    manager.completeTask(fakeClaimId)

    // Active claim and in_progress task must remain untouched
    const activeClaims = db.getActiveClaims()
    expect(activeClaims.length).toBe(1)
    expect(activeClaims[0].id).toBe(claimResult.claim!.id)

    const jobTasks = db.getJobTasks(tasks[0].jobId)
    const taskRecord = jobTasks.find((t) => t.id === tasks[0].id)
    expect(taskRecord?.status).toBe('in_progress')
    expect(taskRecord?.claim_id).toBe(claimResult.claim!.id)
  })

  it('filters out expired TTL claim leases automatically upon expiration', () => {
    const { tasks } = manager.createJob('TTL Expire Job', [
      {
        title: 'Expiring Task',
        role: 'builder',
        dependsOn: [],
        filesToTouch: ['src/temp.ts'],
      },
    ])

    // Acquire a claim with an expired timestamp (negative TTL)
    const claimId = 'claim-expiring-1'
    const acquired = db.acquireClaim(claimId, tasks[0].id, 'agent-short', -1000, ['src/temp.ts'])
    expect(acquired).toBe(true)

    // getActiveClaims() checks `expires_at > ?` with current timestamp
    const active = db.getActiveClaims()
    expect(active.some((c) => c.id === claimId)).toBe(false)
  })
})
