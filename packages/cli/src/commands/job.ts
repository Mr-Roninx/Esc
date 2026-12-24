import * as crypto from 'crypto'
import { loadConfig } from '../config'
import { DB, JobManager, Ledger, Agent, AgentRole } from '@esc/dictionary'

export async function cmdJob(
  args: string[],
  opts: { agent?: string; role?: string; tasks?: string } = {}
): Promise<void> {
  const subCommand = args[0] || 'list'
  const config = loadConfig()
  const db = new DB(config.databasePath)
  const ledger = new Ledger(config.ledgerPath)
  const jobManager = new JobManager(db, ledger)

  try {
    switch (subCommand) {
      case 'create': {
        const tasksFlagIdx = args.indexOf('--tasks')
        const rawTasks =
          opts.tasks ??
          (tasksFlagIdx >= 0 && args[tasksFlagIdx + 1] ? args[tasksFlagIdx + 1] : undefined)
        const goalParts: string[] = []
        for (let i = 1; i < args.length; i++) {
          if (args[i] === '--tasks') {
            i++
            continue
          }
          if (args[i].startsWith('--')) continue
          goalParts.push(args[i])
        }
        const goal = goalParts.join(' ')
        if (!goal) {
          console.error('Usage: esc job create "<goal>" [--tasks "Task A;Task B"]')
          process.exit(1)
        }
        const parsedSubtasks = rawTasks
          ? rawTasks
              .split(';')
              .map((t) => t.trim())
              .filter(Boolean)
              .map((title) => ({
                title,
                role: (/\b(review|verify|audit|security)\b/i.test(title) ? 'reviewer' : 'builder') as AgentRole,
                dependsOn: [] as string[],
              }))
          : undefined
        const { job, tasks } = jobManager.createJob(
          goal,
          parsedSubtasks && parsedSubtasks.length > 0 ? parsedSubtasks : undefined
        )
        console.log(`[esc job] Successfully created Job: ${job.id}`)
        console.log(`Goal: "${job.goal}"`)
        console.log('Subtasks generated for agents:')
        for (const t of tasks) {
          console.log(`  - [${t.id}] ${t.title} (Role: ${t.role}, Depends on: [${t.dependsOn.join(', ')}])`)
        }
        break
      }

      case 'list': {
        const jobs = db.getJobs()
        console.log('=== Esc Multi-Agent Jobs ===')
        if (jobs.length === 0) {
          console.log('No jobs found. Create one with `esc job create "<goal>"`')
        } else {
          for (const j of jobs) {
            console.log(`Job: ${j.id} | Status: ${j.status} | Created: ${new Date(j.created_at).toISOString()}`)
            console.log(`  Goal: ${j.goal}`)
            const tasks = db.getJobTasks(j.id)
            for (const t of tasks) {
              const statusSymbol = t.status === 'completed' ? '✓' : t.status === 'in_progress' ? '▶' : '○'
              console.log(`    ${statusSymbol} [${t.id}] ${t.title} (${t.status}) - Role: ${t.role}`)
            }
          }
        }
        const claims = db.getActiveClaims()
        if (claims.length > 0) {
          console.log('\n--- Active Agent Leases ---')
          for (const c of claims) {
            console.log(`  Claim ${c.id}: Agent ${c.agent_id} working on Task ${c.task_id} (Expires in: ${Math.round((c.expires_at - Date.now()) / 1000)}s)`)
          }
        }
        console.log('============================')
        break
      }

      case 'claim': {
        // e.g. esc job claim --agent agent-1 --role builder
        const agentIdx = args.indexOf('--agent')
        const roleIdx = args.indexOf('--role')
        const agentId =
          opts.agent ||
          (agentIdx >= 0 ? args[agentIdx + 1] : undefined) ||
          `agent-${crypto.randomBytes(3).toString('hex')}`
        const role = (
          opts.role ||
          (roleIdx >= 0 ? args[roleIdx + 1] : undefined) ||
          'builder'
        ) as AgentRole

        const agent: Agent = { id: agentId, name: agentId, role }
        const res = jobManager.claimNextTask(agent, role)

        if (res.success && res.task && res.claim) {
          console.log(`[esc job] Agent ${agentId} claimed task successfully!`)
          console.log(`  Task ID: ${res.task.id}`)
          console.log(`  Title: ${res.task.title}`)
          console.log(`  Claim Lease ID: ${res.claim.id}`)
          console.log(`  Expires: ${new Date(res.claim.expiresAt).toISOString()}`)
          console.log(`  Locked Files: [${res.claim.lockedFiles.join(', ')}]`)
        } else {
          throw new Error(`Claim declined: ${res.reason}`)
        }
        break
      }

      case 'complete': {
        const claimId = args[1]
        if (!claimId) {
          console.error('Usage: esc job complete <claimId>')
          process.exit(1)
        }
        const res = jobManager.completeTask(claimId)
        if (!res.success) throw new Error(res.message)
        console.log(`[esc job] ${res.message}`)
        if (res.handoffFile) {
          console.log(`[esc job] Handoff card registered: ${res.handoffFile}`)
        }
        break
      }

      case 'status': {
        const jobId = args[1]
        if (!jobId) {
          const allJobs = db.getJobs()
          if (allJobs.length === 0) {
            console.log('No jobs found.')
            break
          }
          for (const j of allJobs) {
            const st = jobManager.getJobStatus(j.id)
            console.log(`Job: ${j.id} | Status: ${j.status} | Goal: ${j.goal}`)
            for (const t of st.tasks) {
              console.log(`  - [${t.id}] ${t.title} (${t.status})`)
            }
          }
          break
        }
        const status = jobManager.getJobStatus(jobId)
        if (!status.job) {
          console.error(`Job ${jobId} not found`)
          process.exit(1)
        }
        console.log(`Job: ${status.job.id} | Goal: ${status.job.goal}`)
        console.log('Tasks:')
        for (const t of status.tasks) {
          console.log(`  - [${t.id}] ${t.title} (${t.status})`)
        }
        break
      }

      default:
        console.log('Available esc job commands:')
        console.log('  esc job create "<goal>"    Create and decompose a job')
        console.log('  esc job list               List jobs and active agent claims')
        console.log('  esc job claim --agent <id> Claim next available task lease')
        console.log('  esc job complete <claimId> Mark claimed task complete')
        console.log('  esc job status <jobId>     View details of a job')
    }
  } finally {
    db.close()
  }
}
