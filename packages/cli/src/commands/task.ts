import * as fs from 'fs'
import * as path from 'path'
import * as crypto from 'crypto'
import { JsonlStore, AgentProtocol, Ledger, Source, Confidence } from '@esc/dictionary'
import { findOpenTask, getTaskAgentId, safeTaskFileName } from './task-utils'

interface TaskStartOptions {
  'no-llm'?: boolean
  agent?: string
}

export interface TaskAgentOptions {
  agent?: string
}

function resolveTaskAgentId(explicitAgent?: string): string {
  const candidate = explicitAgent?.trim() || process.env.ESC_AGENT_ID?.trim() || process.env.ESC_AGENT_MODEL?.trim()
  return candidate && candidate.length > 0 ? candidate : 'unknown'
}

export function cmdTaskStart(request: string, options: TaskStartOptions = {}): void {
  const projectRoot = process.cwd()

  if (!fs.existsSync(path.join(projectRoot, '.esc', 'config.json'))) {
    console.error('Esc is not initialized in this project. Run `esc init` first.')
    process.exit(1)
  }

  const store = new JsonlStore(projectRoot)
  const agentId = resolveTaskAgentId(options.agent)

  // Check for unfinished task scoped to this agent (or any open task when unattributed)
  const tasksDir = path.join(projectRoot, '.esc', 'tasks')
  fs.mkdirSync(tasksDir, { recursive: true })

  const existingTasks = fs.readdirSync(tasksDir).filter((f) => f.endsWith('.json'))

  const unfinishedTask = existingTasks.find((f) => {
    try {
      const task = JSON.parse(fs.readFileSync(path.join(tasksDir, f), 'utf-8'))
      if (task.status === 'done') return false
      if (agentId !== 'unknown') {
        return getTaskAgentId(task) === agentId
      }
      return true
    } catch {
      return false
    }
  })

  if (unfinishedTask) {
    const task = JSON.parse(fs.readFileSync(path.join(tasksDir, unfinishedTask), 'utf-8'))
    console.log(`Unfinished task found: ${task.id}`)
    console.log(`Request: ${task.request}`)
    console.log(`Status: ${task.status}`)
    console.log(`Next: ${task.next?.join(', ') || '(none)'}`)
    console.log('')
    console.log('Run `esc handoff` to see the brief, or `esc task done` to close it.')
    return
  }

  const taskId = `task:${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`
  const taskRecord = {
    id: taskId,
    request,
    status: 'in_progress',
    plan: [],
    done: [],
    next: [],
    touched: [],
    touchedFiles: [],
    decisions: [],
    openQuestions: [],
    agent: {
      id: agentId,
      model: agentId,
      started: new Date().toISOString(),
    },
  }

  const fileName = safeTaskFileName(taskId)
  fs.writeFileSync(path.join(tasksDir, fileName), JSON.stringify(taskRecord, null, 2), 'utf-8')

  const revision = store.getRevisions().at(-1)?.id ?? 'rev-0'
  new Ledger(path.join(projectRoot, '.esc', 'ledger')).append({
    branch: 'main',
    commit: 'task-start',
    source: Source.Agent,
    confidence: Confidence.High,
    evidence: `TASK START ${taskId}: ${request}`,
    agentId,
    taskId,
    revision,
    eventType: 'task_start',
  })

  console.log(`Task ${taskId} opened`)
  console.log(`Request: ${request}`)
  console.log(`Revision: ${revision}`)
}

export function cmdTaskNote(text: string, options: TaskAgentOptions = {}): void {
  const projectRoot = process.cwd()
  const tasksDir = path.join(projectRoot, '.esc', 'tasks')
  const requestedAgent = options.agent?.trim() || process.env.ESC_AGENT_ID?.trim() || process.env.ESC_AGENT_MODEL?.trim()

  const taskFile = findOpenTask(tasksDir, requestedAgent) ?? (requestedAgent ? null : findOpenTask(tasksDir))
  if (!taskFile) {
    console.error('No open task found. Start one with `esc task start "<request>"`.')
    process.exit(1)
  }

  const task = JSON.parse(fs.readFileSync(taskFile, 'utf-8'))
  const agentId = requestedAgent || getTaskAgentId(task) || 'unknown'
  task.notes = task.notes || []
  task.notes.push({ text, timestamp: new Date().toISOString(), agentId })
  fs.writeFileSync(taskFile, JSON.stringify(task, null, 2), 'utf-8')

  new Ledger(path.join(projectRoot, '.esc', 'ledger')).append({
    branch: 'main',
    commit: 'task-note',
    source: Source.Agent,
    confidence: Confidence.High,
    evidence: `TASK NOTE ${task.id}: ${text}`,
    agentId,
    taskId: task.id,
    eventType: 'task_note',
  })

  console.log(`Checkpoint recorded for ${task.id}`)
}

export function cmdTaskDone(taskId: string, summary: string, options: TaskAgentOptions = {}): void {
  const projectRoot = process.cwd()
  const tasksDir = path.join(projectRoot, '.esc', 'tasks')
  const trimmedId = (taskId || '').trim()

  if (!trimmedId) {
    console.error('Task ID is required. Usage: esc task done <taskId> --summary "<summary>"')
    process.exit(1)
  }

  let taskFile = path.join(tasksDir, safeTaskFileName(trimmedId))
  if (!fs.existsSync(taskFile) && fs.existsSync(tasksDir)) {
    for (const f of fs.readdirSync(tasksDir)) {
      if (f.endsWith('.json')) {
        try {
          const t = JSON.parse(fs.readFileSync(path.join(tasksDir, f), 'utf-8'))
          if (t.id === trimmedId || t.id?.endsWith(trimmedId) || f.startsWith(trimmedId)) {
            taskFile = path.join(tasksDir, f)
            break
          }
        } catch {
          // ignore
        }
      }
    }
  }

  if (!fs.existsSync(taskFile)) {
    console.error(`Task not found: ${taskId}`)
    process.exit(1)
  }

  const protocol = new AgentProtocol(projectRoot)
  const gate = protocol.completionGate()
  if (!gate.ok) {
    console.error(`\n[BLOCKED] Task Completion Policy Gate failed at Step ${gate.failingStep}:`)
    console.error(`Reason: ${gate.reason}`)
    console.error('\nCompletion Checklist:')
    for (const c of gate.checks) {
      console.error(`  ${c.passed ? '[PASS]' : '[FAIL]'} Step ${c.step}: ${c.name} (${c.details})`)
    }
    process.exit(1)
  }

  const task = JSON.parse(fs.readFileSync(taskFile, 'utf-8'))
  const explicitAgent = options.agent?.trim()
  const agentId = explicitAgent || getTaskAgentId(task) || resolveTaskAgentId()
  task.status = 'done'
  task.summary = summary
  task.completedAt = new Date().toISOString()
  task.lastVerifiedRevision = gate.revisionId
  if (agentId !== 'unknown') {
    task.agent = { ...(task.agent || {}), id: agentId, model: agentId }
  }
  fs.writeFileSync(taskFile, JSON.stringify(task, null, 2), 'utf-8')

  new Ledger(path.join(projectRoot, '.esc', 'ledger')).append({
    branch: 'main',
    commit: 'task-done',
    source: Source.Agent,
    confidence: Confidence.High,
    evidence: `TASK DONE ${task.id}: ${summary}`,
    agentId,
    taskId: task.id,
    revision: gate.revisionId,
    eventType: 'task_done',
  })

  console.log(`Task ${task.id} successfully closed`)
  console.log(`Summary: ${summary}`)
  if (gate.revisionId) {
    console.log(`Verified Revision: ${gate.revisionId}`)
  }
  console.log('\nCompletion Checklist (10/10 passed):')
  for (const c of gate.checks) {
    console.log(`  [PASS] Step ${c.step}: ${c.name}`)
  }
}
