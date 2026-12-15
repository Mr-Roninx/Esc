import { ErrorTaxonomy } from '../core/errorTaxonomy'

export type TaskStatus =
  | 'planned'
  | 'in_progress'
  | 'blocked'
  | 'ready_for_verification'
  | 'completed_verified'
  | 'completed_with_warnings'
  | 'cancelled'

export type TaskAction =
  | 'create'
  | 'start'
  | 'block'
  | 'unblock'
  | 'submit'
  | 'reject_verification'
  | 'verify_pass'
  | 'verify_waive'
  | 'cancel'

export interface TaskActor {
  id: string
  principalType: 'human' | 'agent' | 'service'
}

export interface TaskEvent {
  eventId: string
  taskId: string
  eventType: TaskAction
  fromStatus: TaskStatus | null
  toStatus: TaskStatus
  actor: TaskActor
  sessionId?: string
  operationId: string
  baseRevision: number
  timestamp: string
  touchedPaths: string[]
  evidenceRefs: string[]
  payload?: Record<string, unknown>
}

export interface TaskRecord {
  taskId: string
  title: string
  status: TaskStatus
  actor?: TaskActor
  blockers: string[]
  touchedPaths: string[]
  evidenceRefs: string[]
  history: TaskEvent[]
  createdAt: string
  updatedAt: string
}

const VALID_TRANSITIONS: Record<TaskStatus, { action: TaskAction; next: TaskStatus }[]> = {
  planned: [
    { action: 'start', next: 'in_progress' },
    { action: 'cancel', next: 'cancelled' },
  ],
  in_progress: [
    { action: 'block', next: 'blocked' },
    { action: 'submit', next: 'ready_for_verification' },
    { action: 'cancel', next: 'cancelled' },
  ],
  blocked: [
    { action: 'unblock', next: 'in_progress' },
    { action: 'cancel', next: 'cancelled' },
  ],
  ready_for_verification: [
    { action: 'reject_verification', next: 'in_progress' },
    { action: 'verify_pass', next: 'completed_verified' },
    { action: 'verify_waive', next: 'completed_with_warnings' },
    { action: 'cancel', next: 'cancelled' },
  ],
  completed_verified: [],
  completed_with_warnings: [],
  cancelled: [],
}

export function isValidTaskTransition(
  from: TaskStatus,
  action: TaskAction,
  to: TaskStatus
): boolean {
  const allowed = VALID_TRANSITIONS[from]
  if (!allowed) return false
  return allowed.some((t) => t.action === action && t.next === to)
}

export function assertValidTaskTransition(
  from: TaskStatus,
  action: TaskAction,
  to: TaskStatus
): void {
  if (!isValidTaskTransition(from, action, to)) {
    throw ErrorTaxonomy.illegalTaskTransition(from, to, action)
  }
}
