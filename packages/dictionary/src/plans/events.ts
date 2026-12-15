import * as crypto from 'crypto'
import { Source } from '../core/types'
export { Source }

export function generateUuid(): string {
  return crypto.randomUUID()
}

export enum PlanStatus {
  Proposed = 'proposed',
  Approved = 'approved',
  Rejected = 'rejected',
  TaskChanged = 'task_changed',
}

export interface PlanEvent {
  id: string
  ts: number
  planId: string
  status: PlanStatus
  branch: string
  commit: string
  source: Source
  evidence: string
}

export class PlanEvents {
  static propose(planId: string, branch: string, commit: string, source: Source): PlanEvent {
    return {
      id: generateUuid(),
      ts: Date.now(),
      planId,
      status: PlanStatus.Proposed,
      branch,
      commit,
      source,
      evidence: 'commit:' + commit,
    }
  }

  static approve(planId: string, branch: string, commit: string): PlanEvent {
    return {
      id: generateUuid(),
      ts: Date.now(),
      planId,
      status: PlanStatus.Approved,
      branch,
      commit,
      source: Source.Human,
      evidence: 'commit:' + commit,
    }
  }

  static reject(planId: string, branch: string, commit: string): PlanEvent {
    return {
      id: generateUuid(),
      ts: Date.now(),
      planId,
      status: PlanStatus.Rejected,
      branch,
      commit,
      source: Source.Human,
      evidence: 'commit:' + commit,
    }
  }

  static taskStatusChanged(planId: string, status: string, branch: string, commit: string): PlanEvent {
    return {
      id: generateUuid(),
      ts: Date.now(),
      planId,
      status: PlanStatus.TaskChanged,
      branch,
      commit,
      source: Source.Agent,
      evidence: 'commit:' + commit,
    }
  }
}