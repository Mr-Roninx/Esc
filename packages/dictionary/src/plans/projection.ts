export interface PlanProjection {
  planId: string
  status: string
  createdAt: number
  lastUpdated: number
  branch: string
  commit: string
  tasks: Map<string, string>
}