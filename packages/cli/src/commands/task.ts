import * as fs from 'fs'
import * as path from 'path'
import {
  NOTE_KINDS,
  addTaskNote,
  closeTask,
  findTaskFile,
  noTaskReason,
  pickOpenTask,
  resolveAgentId,
  startTask,
  type NoteKind,
} from '../memory'

interface TaskStartOptions {
  'no-llm'?: boolean
  agent?: string
}

export interface TaskAgentOptions {
  agent?: string
}

export function cmdTaskStart(request: string, options: TaskStartOptions = {}): void {
  const projectRoot = process.cwd()

  if (!fs.existsSync(path.join(projectRoot, '.esc', 'config.json'))) {
    console.error('Esc is not initialized in this project. Run `esc init` first.')
    process.exit(1)
  }

  const { task, revision, existing } = startTask(projectRoot, request, resolveAgentId(options.agent))
  if (existing) {
    console.log(`Unfinished task found: ${task.id}`)
    console.log(`Request: ${task.request}`)
    console.log(`Status: ${task.status}`)
    console.log(`Next: ${task.next?.join(', ') || '(none)'}`)
    console.log('')
    console.log('Run `esc handoff` to see the brief, or `esc task done` to close it.')
    return
  }

  console.log(`Task ${task.id} opened`)
  console.log(`Request: ${request}`)
  console.log(`Revision: ${revision}`)
}

export function cmdTaskNote(text: string, options: TaskAgentOptions & { as?: string } = {}): void {
  const projectRoot = process.cwd()
  const kind = (options.as ?? 'note') as NoteKind
  if (!NOTE_KINDS.includes(kind)) {
    console.error(`Unknown note type: ${options.as}. Use: ${NOTE_KINDS.join(', ')}`)
    process.exit(1)
  }

  const agentId = resolveAgentId(options.agent)
  const target = pickOpenTask(projectRoot, agentId)
  if (!target) {
    console.error(noTaskReason(projectRoot, agentId))
    process.exit(1)
  }

  const task = addTaskNote(projectRoot, target, text, kind, agentId)
  console.log(`Checkpoint recorded for ${task.id}`)
}

export function cmdTaskDone(taskId: string, summary: string, options: TaskAgentOptions = {}): void {
  const projectRoot = process.cwd()

  if (!(taskId || '').trim()) {
    console.error('Task ID is required. Usage: esc task done <taskId> --summary "<summary>"')
    process.exit(1)
  }

  const taskFile = findTaskFile(projectRoot, taskId)
  if (!taskFile) {
    console.error(`Task not found: ${taskId}`)
    process.exit(1)
  }

  const { gate, task } = closeTask(projectRoot, taskFile, summary, options.agent?.trim() || undefined)
  if (!gate.ok || !task) {
    if (!gate.ok) {
      console.error(`\n[BLOCKED] Task Completion Policy Gate failed at Step ${gate.failingStep}:`)
      console.error(`Reason: ${gate.reason}`)
    }
    console.error('\nCompletion Checklist:')
    for (const c of gate.checks) {
      console.error(`  ${c.passed ? '[PASS]' : '[FAIL]'} Step ${c.step}: ${c.name} (${c.details})`)
    }
    process.exit(1)
  }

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
