import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import * as os from 'os'
import { TaskCoordinator, isValidTaskTransition, assertValidTaskTransition } from '../packages/dictionary/src/protocol'
import { GraphTransactionService } from '../packages/dictionary/src/transaction/service'
import { JsonlStore } from '../packages/dictionary/src/store/jsonl'
import { DB } from '../packages/dictionary/src/store/db'

describe('Task State Machine & Completion Gates (§ 12.5, § 13.1)', () => {
  let tmpDir: string
  let txService: GraphTransactionService
  let coordinator: TaskCoordinator

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'esc-task-test-'))
    const escDir = path.join(tmpDir, '.esc')
    fs.mkdirSync(escDir, { recursive: true })
    fs.writeFileSync(path.join(escDir, 'config.json'), JSON.stringify({ databasePath: '.esc/db.sqlite' }))

    const store = new JsonlStore(tmpDir)
    const db = new DB(path.join(escDir, 'db.sqlite'))
    txService = new GraphTransactionService(tmpDir, store, db)
    coordinator = new TaskCoordinator({
      projectRoot: tmpDir,
      transactionService: txService,
    })
  })

  afterEach(() => {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    } catch {
      // Ignore cleanup error
    }
  })

  describe('State Machine Transitions (§ 13.1)', () => {
    it('validates legal transitions and rejects illegal transitions', () => {
      expect(isValidTaskTransition('planned', 'start', 'in_progress')).toBe(true)
      expect(isValidTaskTransition('in_progress', 'submit', 'ready_for_verification')).toBe(true)
      expect(isValidTaskTransition('ready_for_verification', 'verify_pass', 'completed_verified')).toBe(true)
      expect(isValidTaskTransition('ready_for_verification', 'verify_waive', 'completed_with_warnings')).toBe(true)

      // Illegal jumps
      expect(isValidTaskTransition('planned', 'verify_pass', 'completed_verified')).toBe(false)
      expect(isValidTaskTransition('completed_verified', 'start', 'in_progress')).toBe(false)
      expect(isValidTaskTransition('cancelled', 'start', 'in_progress')).toBe(false)

      expect(() => {
        assertValidTaskTransition('planned', 'verify_pass', 'completed_verified')
      }).toThrowError(/ILLEGAL_TASK_TRANSITION/)
    })

    it('advances task lifecycle: planned -> in_progress -> blocked -> in_progress', async () => {
      const task = await coordinator.createTask(
        'Implement OAuth Flow',
        { id: 'user:alice', principalType: 'human' },
        'op:task-create-1'
      )
      expect(task.status).toBe('planned')

      const started = await coordinator.startTask(
        task.taskId,
        { id: 'agent:claude', principalType: 'agent' },
        'op:task-start-1'
      )
      expect(started.status).toBe('in_progress')

      const blocked = await coordinator.blockTask(
        task.taskId,
        'Waiting on client credentials',
        { id: 'agent:claude', principalType: 'agent' },
        'op:task-block-1'
      )
      expect(blocked.status).toBe('blocked')
      expect(blocked.blockers).toContain('Waiting on client credentials')

      const unblocked = await coordinator.unblockTask(
        task.taskId,
        { id: 'user:alice', principalType: 'human' },
        'op:task-unblock-1'
      )
      expect(unblocked.status).toBe('in_progress')
      expect(unblocked.blockers.length).toBe(0)
    })
  })

  describe('Verifiable Completion Gates (§ 12.5)', () => {
    it('rejects verification if test execution evidence is missing or failed', async () => {
      const task = await coordinator.createTask(
        'Refactor Database Layer',
        { id: 'user:alice', principalType: 'human' },
        'op:task-db-1'
      )
      await coordinator.startTask(task.taskId, { id: 'agent:claude', principalType: 'agent' }, 'op:task-db-2')
      await coordinator.submitTask(
        task.taskId,
        ['src/db.ts'],
        ['file:src/db.ts'],
        { id: 'agent:claude', principalType: 'agent' },
        'op:task-db-3'
      )

      // Attempt verification with failed test
      await expect(
        coordinator.verifyTask(
          task.taskId,
          {
            touchedFiles: ['src/db.ts'],
            sourceFingerprintMatchesCommitted: true,
            ruleViolations: [],
            testEvidence: [
              {
                testId: 'tests/db.test.ts',
                status: 'failed',
                runner: 'vitest',
              },
            ],
          },
          { id: 'service:verifier', principalType: 'service' },
          'op:verify-fail'
        )
      ).rejects.toThrowError(/Completion gate failed/)

      // Task reverts to in_progress upon failure
      const updatedTask = coordinator.getTask(task.taskId)
      expect(updatedTask?.status).toBe('in_progress')
    })

    it('transitions to completed_verified when all 5 gates pass with actual runner evidence', async () => {
      const task = await coordinator.createTask(
        'Add Health Endpoint',
        { id: 'user:alice', principalType: 'human' },
        'op:task-health-1'
      )
      await coordinator.startTask(task.taskId, { id: 'agent:claude', principalType: 'agent' }, 'op:task-health-2')
      await coordinator.submitTask(
        task.taskId,
        ['src/health.ts', 'tests/health.test.ts'],
        ['file:src/health.ts'],
        { id: 'agent:claude', principalType: 'agent' },
        'op:task-health-3'
      )

      const result = await coordinator.verifyTask(
        task.taskId,
        {
          touchedFiles: ['src/health.ts', 'tests/health.test.ts'],
          sourceFingerprintMatchesCommitted: true,
          ruleViolations: [{ ruleId: 'no-console', severity: 'warning', message: 'console.log noticed' }],
          testEvidence: [
            {
              testId: 'tests/health.test.ts',
              status: 'passed',
              runner: 'vitest',
              executionFingerprint: 'exec:99812',
            },
          ],
        },
        { id: 'service:verifier', principalType: 'service' },
        'op:verify-pass-1'
      )

      expect(result.task.status).toBe('completed_verified')
      expect(result.evaluation.passed).toBe(true)
      expect(result.evaluation.canTransitionTo).toBe('completed_verified')
      expect(result.evaluation.gateResults.every((g) => g.passed)).toBe(true)
    })

    it('transitions to completed_with_warnings when authorized waiver is supplied (§ 12.5)', async () => {
      const task = await coordinator.createTask(
        'Quick Hotfix in Production',
        { id: 'user:alice', principalType: 'human' },
        'op:task-hotfix-1'
      )
      await coordinator.startTask(task.taskId, { id: 'agent:claude', principalType: 'agent' }, 'op:task-hotfix-2')
      await coordinator.submitTask(
        task.taskId,
        ['src/patch.ts'],
        [],
        { id: 'agent:claude', principalType: 'agent' },
        'op:task-hotfix-3'
      )

      // Tests missing, but waiver provided
      const result = await coordinator.verifyTask(
        task.taskId,
        {
          touchedFiles: ['src/patch.ts'],
          sourceFingerprintMatchesCommitted: true,
          ruleViolations: [],
          testEvidence: [], // No tests!
          waiver: {
            reason: 'Critical production hotfix, smoke tests conducted manually in staging',
            authorizedBy: 'principal:lead-architect',
          },
        },
        { id: 'user:alice', principalType: 'human' },
        'op:verify-waive-1'
      )

      expect(result.task.status).toBe('completed_with_warnings')
      expect(result.evaluation.canTransitionTo).toBe('completed_with_warnings')
      expect(result.evaluation.waiverApplied?.authorizedBy).toBe('principal:lead-architect')
    })
  })

  describe('Event Sourcing & Projection Replay (§ 13.1)', () => {
    it('deterministically recovers task projection from events.jsonl on reboot', async () => {
      const task = await coordinator.createTask(
        'Persistent Task Replay',
        { id: 'user:bob', principalType: 'human' },
        'op:replay-1'
      )
      await coordinator.startTask(task.taskId, { id: 'agent:claude', principalType: 'agent' }, 'op:replay-2')
      await coordinator.blockTask(task.taskId, 'Need API spec', { id: 'agent:claude', principalType: 'agent' }, 'op:replay-3')

      // Create new coordinator instance pointing to same tmpDir
      const rebootedCoordinator = new TaskCoordinator({
        projectRoot: tmpDir,
        transactionService: txService,
      })

      const replayedTask = rebootedCoordinator.getTask(task.taskId)
      expect(replayedTask).toBeDefined()
      expect(replayedTask?.title).toBe('Persistent Task Replay')
      expect(replayedTask?.status).toBe('blocked')
      expect(replayedTask?.blockers).toContain('Need API spec')
      expect(replayedTask?.history.length).toBe(3)
    })
  })
})
