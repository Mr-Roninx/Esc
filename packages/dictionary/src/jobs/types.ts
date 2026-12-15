export type AgentRole = 'planner' | 'builder' | 'reviewer' | 'tester'

export interface Agent {
  id: string
  name: string
  role: AgentRole
  capabilities?: string[]
}

export type TaskStatus = 'pending' | 'in_progress' | 'completed' | 'blocked' | 'failed'

export interface Job {
  id: string
  goal: string
  status: 'active' | 'completed' | 'cancelled'
  createdAt: number
  updatedAt: number
}

export interface JobTask {
  id: string
  jobId: string
  title: string
  role: AgentRole
  dependsOn: string[]
  filesToTouch: string[]
  status: TaskStatus
  claimId?: string | null
}

export interface ClaimLease {
  id: string
  taskId: string
  agentId: string
  leasedAt: number
  expiresAt: number
  lockedFiles: string[]
}
