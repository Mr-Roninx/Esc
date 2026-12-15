import * as fs from 'fs'
import * as path from 'path'
import * as crypto from 'crypto'
import {
  TaskRecord,
  TaskEvent,
  TaskStatus,
  TaskAction,
  TaskActor,
  assertValidTaskTransition,
} from './task-state'
import {
  CompletionGateValidator,
  CompletionGateInput,
  CompletionGateEvaluation,
  CompletionGatePolicy,
} from './completion-gate'
import { ErrorTaxonomy } from '../core/errorTaxonomy'
import { GraphTransactionService } from '../transaction/service'

export interface TaskCoordinatorOptions {
  projectRoot: string
  transactionService: GraphTransactionService
  gatePolicy?: CompletionGatePolicy
}

export class TaskCoordinator {
  private readonly projectRoot: string
  private readonly transactionService: GraphTransactionService
  private readonly gateValidator: CompletionGateValidator
  private readonly eventsFilePath: string

  private tasks: Map<string, TaskRecord> = new Map()
  private events: TaskEvent[] = []

  constructor(options: TaskCoordinatorOptions) {
    this.projectRoot = path.resolve(options.projectRoot)
    this.transactionService = options.transactionService
    this.gateValidator = new CompletionGateValidator(options.gatePolicy)

    const tasksDir = path.join(this.projectRoot, '.esc', 'tasks')
    if (!fs.existsSync(tasksDir)) {
      fs.mkdirSync(tasksDir, { recursive: true })
    }
    this.eventsFilePath = path.join(tasksDir, 'events.jsonl')
    this.replayEvents()
  }

  private replayEvents(): void {
    this.tasks.clear()
    this.events = []
    if (!fs.existsSync(this.eventsFilePath)) return

    try {
      const content = fs.readFileSync(this.eventsFilePath, 'utf-8')
      const lines = content.split('\n').filter((l) => l.trim().length > 0)
      for (const line of lines) {
        try {
          const ev = JSON.parse(line) as TaskEvent
          this.events.push(ev)
          this.applyEventToProjection(ev)
        } catch {
          // Skip corrupt line
        }
      }
    } catch {
      // Replay error
    }
  }

  private applyEventToProjection(ev: TaskEvent): void {
    let task = this.tasks.get(ev.taskId)

    if (!task) {
      task = {
        taskId: ev.taskId,
        title: (ev.payload?.title as string) ?? ev.taskId,
        status: ev.toStatus,
        actor: ev.actor,
        blockers: [],
        touchedPaths: [...ev.touchedPaths],
        evidenceRefs: [...ev.evidenceRefs],
        history: [ev],
        createdAt: ev.timestamp,
        updatedAt: ev.timestamp,
      }
      this.tasks.set(ev.taskId, task)
      return
    }

    task.status = ev.toStatus
    task.updatedAt = ev.timestamp
    task.actor = ev.actor
    task.history.push(ev)

    for (const p of ev.touchedPaths) {
      if (!task.touchedPaths.includes(p)) task.touchedPaths.push(p)
    }
    for (const r of ev.evidenceRefs) {
      if (!task.evidenceRefs.includes(r)) task.evidenceRefs.push(r)
    }

    if (ev.eventType === 'block' && ev.payload?.reason) {
      const reason = String(ev.payload.reason)
      if (!task.blockers.includes(reason)) task.blockers.push(reason)
    } else if (ev.eventType === 'unblock') {
      task.blockers = []
    }
  }

  private async commitTaskEvent(
    taskId: string,
    action: TaskAction,
    targetStatus: TaskStatus,
    actor: TaskActor,
    operationId: string,
    options?: {
      touchedPaths?: string[]
      evidenceRefs?: string[]
      payload?: Record<string, unknown>
    }
  ): Promise<TaskRecord> {
    const task = this.tasks.get(taskId)
    const fromStatus: TaskStatus | null = task ? task.status : null

    if (action !== 'create') {
      if (!task) throw ErrorTaxonomy.notFound('Task', taskId)
      assertValidTaskTransition(task.status, action, targetStatus)
    }

    const currentHead = this.transactionService.getCurrentRevision()
    const now = new Date().toISOString()
    const eventId = `evt:task-${crypto.randomBytes(6).toString('hex')}`

    const ev: TaskEvent = {
      eventId,
      taskId,
      eventType: action,
      fromStatus,
      toStatus: targetStatus,
      actor,
      operationId,
      baseRevision: currentHead,
      timestamp: now,
      touchedPaths: options?.touchedPaths ?? [],
      evidenceRefs: options?.evidenceRefs ?? [],
      payload: options?.payload,
    }

    // Atomic commit through GraphTransactionService
    await this.transactionService.commit({
      expectedRevision: currentHead,
      operationId,
      actor: { id: actor.id, principalType: actor.principalType },
      delta: {},
      events: [ev as any],
    })

    // Append to tasks event log
    fs.appendFileSync(this.eventsFilePath, JSON.stringify(ev) + '\n', 'utf-8')
    this.events.push(ev)
    this.applyEventToProjection(ev)

    return this.tasks.get(taskId)!
  }

  public async createTask(
    title: string,
    actor: TaskActor,
    operationId: string,
    taskId?: string
  ): Promise<TaskRecord> {
    const id = taskId ?? `task:${crypto.randomBytes(4).toString('hex')}`
    return await this.commitTaskEvent(id, 'create', 'planned', actor, operationId, {
      payload: { title },
    })
  }

  public async startTask(
    taskId: string,
    actor: TaskActor,
    operationId: string
  ): Promise<TaskRecord> {
    return await this.commitTaskEvent(taskId, 'start', 'in_progress', actor, operationId)
  }

  public async blockTask(
    taskId: string,
    reason: string,
    actor: TaskActor,
    operationId: string
  ): Promise<TaskRecord> {
    return await this.commitTaskEvent(taskId, 'block', 'blocked', actor, operationId, {
      payload: { reason },
    })
  }

  public async unblockTask(
    taskId: string,
    actor: TaskActor,
    operationId: string
  ): Promise<TaskRecord> {
    return await this.commitTaskEvent(taskId, 'unblock', 'in_progress', actor, operationId)
  }

  public async submitTask(
    taskId: string,
    touchedPaths: string[],
    evidenceRefs: string[],
    actor: TaskActor,
    operationId: string
  ): Promise<TaskRecord> {
    return await this.commitTaskEvent(
      taskId,
      'submit',
      'ready_for_verification',
      actor,
      operationId,
      {
        touchedPaths,
        evidenceRefs,
      }
    )
  }

  public async verifyTask(
    taskId: string,
    gateInput: Omit<CompletionGateInput, 'task'>,
    actor: TaskActor,
    operationId: string
  ): Promise<{ task: TaskRecord; evaluation: CompletionGateEvaluation }> {
    const task = this.tasks.get(taskId)
    if (!task) throw ErrorTaxonomy.notFound('Task', taskId)

    const evaluation = this.gateValidator.evaluateGates({
      ...gateInput,
      task,
    })

    if (!evaluation.passed || !evaluation.canTransitionTo) {
      // Revert to in_progress if verification failed (§ 13.1), deduplicating retries by operationId
      const rejectOpId = `${operationId}:reject`
      if (!this.events.some((e) => e.operationId === rejectOpId)) {
        await this.commitTaskEvent(
          taskId,
          'reject_verification',
          'in_progress',
          actor,
          rejectOpId,
          {
            payload: { failureReasons: evaluation.failureReasons },
          }
        )
      }
      throw ErrorTaxonomy.validationFailed(
        'Completion gate failed: ' + evaluation.failureReasons.join('; ')
      )
    }

    if (evaluation.canTransitionTo === 'completed_verified') {
      const updated = await this.commitTaskEvent(
        taskId,
        'verify_pass',
        'completed_verified',
        actor,
        operationId,
        {
          payload: { gateResults: evaluation.gateResults },
        }
      )
      return { task: updated, evaluation }
    } else {
      const updated = await this.commitTaskEvent(
        taskId,
        'verify_waive',
        'completed_with_warnings',
        actor,
        operationId,
        {
          payload: {
            gateResults: evaluation.gateResults,
            waiver: evaluation.waiverApplied,
          },
        }
      )
      return { task: updated, evaluation }
    }
  }

  public async cancelTask(
    taskId: string,
    reason: string,
    actor: TaskActor,
    operationId: string
  ): Promise<TaskRecord> {
    return await this.commitTaskEvent(taskId, 'cancel', 'cancelled', actor, operationId, {
      payload: { reason },
    })
  }

  public getTask(taskId: string): TaskRecord | undefined {
    return this.tasks.get(taskId)
  }

  public listTasks(): TaskRecord[] {
    return Array.from(this.tasks.values())
  }
}
