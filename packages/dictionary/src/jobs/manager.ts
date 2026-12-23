import { currentBranch } from '../core/git'
import * as fs from 'fs'
import * as path from 'path'
import * as crypto from 'crypto'
import { DB } from '../store/db'
import { Ledger } from '../core/ledger'
import { Confidence, Source } from '../core/types'
import { Agent, AgentRole, ClaimLease, Job, JobTask, TaskStatus } from './types'
import { SecurityAuthorizer } from '../security/authorizer'

function generateId(): string {
  return crypto.randomBytes(6).toString('hex')
}

export class JobManager {
  private projectRoot: string

  constructor(
    private db: DB,
    private ledger?: Ledger,
    projectRoot: string = process.cwd()
  ) {
    this.projectRoot = path.resolve(projectRoot)
  }

  createJob(
    goal: string,
    subtasks?: Array<{
      title: string
      role?: AgentRole
      dependsOn?: string[]
      filesToTouch?: string[]
    }>
  ): { job: Job; tasks: JobTask[] } {
    const jobId = 'job-' + generateId()
    this.db.createJob(jobId, goal)

    const now = Date.now()
    const job: Job = {
      id: jobId,
      goal,
      status: 'active',
      createdAt: now,
      updatedAt: now,
    }

    const tasks: JobTask[] = []

    if (subtasks && subtasks.length > 0) {
      for (let i = 0; i < subtasks.length; i++) {
        const item = subtasks[i]
        const taskId = `task-${jobId}-${i + 1}`
        const role = item.role || 'builder'
        const dependsOn = item.dependsOn || []
        const filesToTouch = item.filesToTouch || []

        this.db.createJobTask(taskId, jobId, item.title, role, dependsOn, filesToTouch)
        tasks.push({
          id: taskId,
          jobId,
          title: item.title,
          role,
          dependsOn,
          filesToTouch,
          status: 'pending',
        })
      }
    } else {
      // Auto-decompose standard 3-tier task
      const t1 = `task-${jobId}-1`
      const t2 = `task-${jobId}-2`
      const t3 = `task-${jobId}-3`

      this.db.createJobTask(t1, jobId, `Design & Data Layer for ${goal}`, 'builder', [], [])
      this.db.createJobTask(t2, jobId, `API Routes & Implementation for ${goal}`, 'builder', [t1], [])
      this.db.createJobTask(t3, jobId, `Verification & Security Review for ${goal}`, 'reviewer', [t2], [])

      tasks.push(
        { id: t1, jobId, title: `Design & Data Layer for ${goal}`, role: 'builder', dependsOn: [], filesToTouch: [], status: 'pending' },
        { id: t2, jobId, title: `API Routes & Implementation for ${goal}`, role: 'builder', dependsOn: [t1], filesToTouch: [], status: 'pending' },
        { id: t3, jobId, title: `Verification & Security Review for ${goal}`, role: 'reviewer', dependsOn: [t2], filesToTouch: [], status: 'pending' }
      )
    }

    if (this.ledger) {
      this.ledger.append({
        branch: currentBranch(this.projectRoot) ?? 'unknown',
        commit: 'job-init',
        source: Source.Agent,
        confidence: Confidence.High,
        evidence: `esc job create "${goal}" (id: ${jobId})`,
      })
    }

    return { job, tasks }
  }

  claimNextTask(
    agent: Agent,
    preferredRole?: AgentRole,
    ttlMs: number = 300000
  ): { success: boolean; claim?: ClaimLease; task?: JobTask; reason?: string } {
    const jobs = this.db.getJobs().filter((j) => j.status === 'active')
    if (jobs.length === 0) {
      return { success: false, reason: 'No active jobs available' }
    }

    for (const job of jobs) {
      const tasks = this.db.getJobTasks(job.id) as Array<{
        id: string
        job_id: string
        title: string
        role: AgentRole
        depends_on: string
        files_to_touch: string
        status: TaskStatus
        claim_id: string | null
      }>

      const completedTaskIds = new Set(
        tasks.filter((t) => t.status === 'completed').map((t) => t.id)
      )

      for (const t of tasks) {
        // Auto-reclaim orphaned tasks whose lease TTL expired (e.g. worker crash)
        if (t.status === 'in_progress' && t.claim_id) {
          const activeClaims = this.db.getActiveClaims()
          const isStillActive = activeClaims.some((c: any) => c.id === t.claim_id)
          if (!isStillActive) {
            const freed = this.db.db
              .prepare("UPDATE job_tasks SET status = 'pending', claim_id = NULL WHERE id = ? AND claim_id = ?")
              .run(t.id, t.claim_id)
            if (freed.changes === 0) continue // Another worker already took over this task
            this.db.db.prepare('DELETE FROM claims WHERE id = ?').run(t.claim_id)
            t.status = 'pending'
            t.claim_id = null
          }
        }

        if (t.status !== 'pending') continue

        // Check role compatibility
        const targetRole = preferredRole || agent.role
        if (t.role !== targetRole && agent.role !== 'planner') {
          continue
        }

        // Check if all dependencies are satisfied
        const dependsOn = JSON.parse(t.depends_on || '[]') as string[]
        const allDependenciesMet = dependsOn.every((depId) => completedTaskIds.has(depId))
        if (!allDependenciesMet) {
          continue // Still blocked by prerequisites
        }

        // Try to acquire claim lease with file lock check
        const claimId = 'claim-' + generateId()
        const filesToTouch = JSON.parse(t.files_to_touch || '[]') as string[]
        const acquired = this.db.acquireClaim(claimId, t.id, agent.id, ttlMs, filesToTouch)

        if (acquired) {
          const now = Date.now()
          const claim: ClaimLease = {
            id: claimId,
            taskId: t.id,
            agentId: agent.id,
            leasedAt: now,
            expiresAt: now + ttlMs,
            lockedFiles: filesToTouch,
          }

          const jobTask: JobTask = {
            id: t.id,
            jobId: t.job_id,
            title: t.title,
            role: t.role,
            dependsOn,
            filesToTouch,
            status: 'in_progress',
            claimId,
          }

          if (this.ledger) {
            this.ledger.append({
              branch: currentBranch(this.projectRoot) ?? 'unknown',
              commit: 'task-claim',
              source: Source.Agent,
              confidence: Confidence.High,
              evidence: `Agent ${agent.name} (${agent.id}) claimed task ${t.id}`,
            })
          }

          return { success: true, claim, task: jobTask }
        }
      }
    }

    return {
      success: false,
      reason: 'No eligible tasks ready for claiming (all tasks either completed, in-progress, or file-locked)',
    }
  }

  completeTask(
    claimId: string,
    handoffData?: { outputs?: string[]; contracts?: Record<string, unknown>; notes?: string }
  ): { success: boolean; message: string; handoffFile?: string } {
    const existingClaim = this.db.db
      .prepare('SELECT * FROM claims WHERE id = ?')
      .get(claimId) as { id: string; expires_at: number } | undefined

    if (!existingClaim || existingClaim.expires_at <= Date.now()) {
      return {
        success: false,
        message: `Claim ${claimId} does not exist or has expired`,
      }
    }

    this.db.releaseClaim(claimId, true)

    let handoffFile: string | undefined
    try {
      const handoffsDir = SecurityAuthorizer.assertPathContained(this.projectRoot, '.esc/ledger/handoffs')
      if (!fs.existsSync(handoffsDir)) {
        fs.mkdirSync(handoffsDir, { recursive: true })
      }

      const handoffPayload = {
        claimId,
        completedAt: new Date().toISOString(),
        outputs: handoffData?.outputs || [],
        contracts: handoffData?.contracts || {},
        notes: handoffData?.notes || 'Task completed and verified by agent.',
      }

      const safeClaim = claimId.replace(/[^a-zA-Z0-9_-]/g, '_')
      handoffFile = SecurityAuthorizer.assertPathContained(
        handoffsDir,
        `handoff-${safeClaim}.json`
      ).replace(/\\/g, '/')
      fs.writeFileSync(handoffFile, JSON.stringify(handoffPayload, null, 2), 'utf-8')
    } catch {
      // Non-fatal if handoffs directory is not writable
    }

    if (this.ledger) {
      this.ledger.append({
        branch: currentBranch(this.projectRoot) ?? 'unknown',
        commit: 'task-done',
        source: Source.Agent,
        confidence: Confidence.High,
        evidence: `Claim ${claimId} released and task marked completed${handoffFile ? ` (handoff: ${handoffFile})` : ''}`,
      })
    }

    return {
      success: true,
      message: `Task for claim ${claimId} successfully marked completed`,
      handoffFile,
    }
  }

  releaseClaim(claimId: string): void {
    this.db.releaseClaim(claimId, false)
  }

  getJobStatus(jobId: string): { job: Job | null; tasks: JobTask[]; activeClaims: ClaimLease[] } {
    const jobs = this.db.getJobs()
    const row = jobs.find((j) => j.id === jobId)
    if (!row) {
      return { job: null, tasks: [], activeClaims: [] }
    }

    const job: Job = {
      id: row.id,
      goal: row.goal,
      status: row.status,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }

    const rawTasks = this.db.getJobTasks(jobId)
    const tasks: JobTask[] = rawTasks.map((t) => ({
      id: t.id,
      jobId: t.job_id,
      title: t.title,
      role: t.role,
      dependsOn: JSON.parse(t.depends_on || '[]'),
      filesToTouch: JSON.parse(t.files_to_touch || '[]'),
      status: t.status,
      claimId: t.claim_id,
    }))

    const activeClaims: ClaimLease[] = (this.db.getActiveClaims() as any[]).map((c) => ({
      id: c.id,
      taskId: c.task_id,
      agentId: c.agent_id,
      leasedAt: c.leased_at,
      expiresAt: c.expires_at,
      lockedFiles: JSON.parse(c.locked_files || '[]'),
    }))

    return { job, tasks, activeClaims }
  }
}
