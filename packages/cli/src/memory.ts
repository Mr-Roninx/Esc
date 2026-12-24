/**
 * Esc's working memory: tasks, notes, decisions and handoffs.
 * The command line and the AI tools both use these, so they always follow the same rules.
 */
import * as crypto from 'crypto'
import * as fs from 'fs'
import * as path from 'path'
import {
  AgentProtocol,
  Confidence,
  DB,
  JsonlStore,
  Ledger,
  Source,
  currentBranch,
  withFileLock,
  type CompletionGateResult,
  type DecisionNode,
} from '@esc/dictionary'
import { atomicWritePrivateFile } from './atomic-file'
import { findNodes } from './commands/find-node'
import { loadConfig } from './config'
import { workspacePath } from './workspace-boundary'

export interface TaskNote {
  text: string
  timestamp: string
  agentId?: string
  file?: string
}

export interface TaskFileRecord {
  id: string
  request: string
  status: string
  plan: string[]
  done: string[]
  next: string[]
  touched: string[]
  touchedFiles: string[]
  decisions: string[]
  openQuestions: string[]
  notes?: TaskNote[]
  agent?: { id?: string; model?: string; started?: string }
  summary?: string
  completedAt?: string
  lastVerifiedRevision?: string
}

export interface OpenTask {
  file: string
  task: TaskFileRecord
}

export const NOTE_KINDS = ['note', 'done', 'next', 'question', 'answered'] as const
export type NoteKind = (typeof NOTE_KINDS)[number]

export const NO_OPEN_TASK = 'No open task found. Start one with `esc task start "<request>"`.'
export const SEVERAL_TASKS = 'Several tasks are open. Say which agent this is for.'

const newId = (kind: string) =>
  `${kind}:${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`

function safeName(id: string, ext: string): string {
  return `${id.replace(/[^a-zA-Z0-9_-]/g, '_')}${ext}`
}

function tasksDir(projectRoot: string): string {
  return workspacePath(projectRoot, '.esc/tasks')
}

/** The agent named by the caller, or by the environment. Undefined when nobody said. */
export function resolveAgentId(...candidates: Array<string | undefined>): string | undefined {
  for (const candidate of [...candidates, process.env.ESC_AGENT_ID, process.env.ESC_AGENT_MODEL]) {
    const id = candidate?.trim()
    if (id && id !== 'unknown') return id
  }
  return undefined
}

export function getTaskAgentId(task: Pick<TaskFileRecord, 'agent'>): string | undefined {
  const id = task.agent?.id ?? task.agent?.model
  return typeof id === 'string' && id.trim() && id !== 'unknown' ? id.trim() : undefined
}

function readTask(file: string): TaskFileRecord | null {
  try {
    const task = JSON.parse(fs.readFileSync(file, 'utf-8'))
    return task && typeof task === 'object' && typeof task.id === 'string' ? task : null
  } catch {
    return null // A damaged task file must not hide the others
  }
}

export function listOpenTasks(projectRoot: string): OpenTask[] {
  const dir = tasksDir(projectRoot)
  if (!fs.existsSync(dir)) return []
  return fs
    .readdirSync(dir)
    .filter((name) => name.endsWith('.json'))
    .sort()
    .map((name) => ({ file: path.join(dir, name), task: readTask(path.join(dir, name)) }))
    .filter((entry): entry is OpenTask => entry.task !== null && entry.task.status !== 'done')
}

/**
 * The open task that work belongs to: the agent's own, or one nobody has claimed. Someone who
 * gives no name also gets the only open task. Never picks another named agent's task for an agent.
 */
export function pickOpenTask(projectRoot: string, agentId?: string): OpenTask | null {
  const open = listOpenTasks(projectRoot)
  const own = agentId && open.find(({ task }) => getTaskAgentId(task) === agentId)
  if (own) return own
  const unclaimed = open.find(({ task }) => !getTaskAgentId(task))
  if (unclaimed) return unclaimed
  return !agentId && open.length === 1 ? open[0] : null
}

/** Why pickOpenTask found nothing. */
export function noTaskReason(projectRoot: string, agentId?: string): string {
  return !agentId && listOpenTasks(projectRoot).length > 1 ? SEVERAL_TASKS : NO_OPEN_TASK
}

/** Finds a task by its full id, or by the end of it. */
export function findTaskFile(projectRoot: string, taskId: string): string | null {
  const id = taskId.trim()
  const dir = tasksDir(projectRoot)
  if (!id || !fs.existsSync(dir)) return null
  const exact = workspacePath(dir, safeName(id, '.json'))
  if (fs.existsSync(exact)) return exact
  for (const name of fs.readdirSync(dir).sort()) {
    if (!name.endsWith('.json')) continue
    const file = path.join(dir, name)
    const task = readTask(file)
    if (task && (task.id === id || task.id.endsWith(id) || name.startsWith(id))) return file
  }
  return null
}

/** Changes one task file. Agents saving at the same moment wait for each other. */
export function updateTaskFile(file: string, change: (task: TaskFileRecord) => void): TaskFileRecord {
  return withFileLock(
    `${file}.lock`,
    () => {
      const task = JSON.parse(fs.readFileSync(file, 'utf-8')) as TaskFileRecord
      change(task)
      atomicWritePrivateFile(file, JSON.stringify(task, null, 2))
      return task
    },
    { waitMs: 10_000 }
  )
}

function appendLedger(
  projectRoot: string,
  entry: { commit: string; evidence: string; eventType: string; agentId?: string; taskId?: string; revision?: string; branch?: string }
): string {
  return new Ledger(workspacePath(projectRoot, loadConfig({}, projectRoot).ledgerPath)).append({
    source: Source.Agent,
    confidence: Confidence.High,
    ...entry,
    branch: entry.branch ?? currentBranch(projectRoot) ?? 'unknown',
  })
}

/** Opens a task, or returns the agent's unfinished one. */
export function startTask(
  projectRoot: string,
  request: string,
  agentId?: string
): { task: TaskFileRecord; revision: string; existing: boolean } {
  const store = new JsonlStore(projectRoot)
  const revision = store.getRevisions().at(-1)?.id ?? 'rev-0'
  const dir = tasksDir(projectRoot)
  fs.mkdirSync(dir, { recursive: true })

  const result = withFileLock(path.join(dir, 'start.lock'), () => {
    const unfinished = listOpenTasks(projectRoot).find(
      ({ task }) => !agentId || getTaskAgentId(task) === agentId
    )
    if (unfinished) return { task: unfinished.task, existing: true }

    const id = agentId ?? 'unknown'
    const task: TaskFileRecord = {
      id: newId('task'),
      request,
      status: 'in_progress',
      plan: [],
      done: [],
      next: [],
      touched: [],
      touchedFiles: [],
      decisions: [],
      openQuestions: [],
      agent: { id, model: id, started: new Date().toISOString() },
    }
    atomicWritePrivateFile(workspacePath(dir, safeName(task.id, '.json')), JSON.stringify(task, null, 2))
    return { task, existing: false }
  })

  if (!result.existing) {
    appendLedger(projectRoot, {
      commit: 'task-start',
      evidence: `TASK START ${result.task.id}: ${request}`,
      agentId: agentId ?? 'unknown',
      taskId: result.task.id,
      revision,
      eventType: 'task_start',
    })
  }
  return { ...result, revision }
}

const sameText = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/**
 * Saves a checkpoint. "done", "next" and "question" fill those parts of the handoff;
 * "answered" closes an open question with the same words.
 */
export function addTaskNote(
  projectRoot: string,
  target: OpenTask,
  text: string,
  kind: NoteKind,
  agentId?: string
): TaskFileRecord {
  const author = agentId ?? getTaskAgentId(target.task)
  const task = updateTaskFile(target.file, (current) => {
    const without = (list: string[] | undefined) => (list ?? []).filter((item) => !sameText(item, text))
    if (kind === 'done') {
      current.done = [...without(current.done), text]
      current.next = without(current.next)
    } else if (kind === 'next') {
      current.next = [...without(current.next), text]
    } else if (kind === 'question') {
      current.openQuestions = [...without(current.openQuestions), text]
    } else {
      if (kind === 'answered') {
        const remaining = without(current.openQuestions)
        if (remaining.length === (current.openQuestions ?? []).length) {
          throw new Error(`No open question matches "${text}".`)
        }
        current.openQuestions = remaining
      }
      current.notes = [
        ...(current.notes ?? []),
        {
          text: kind === 'answered' ? `Answered: ${text}` : text,
          timestamp: new Date().toISOString(),
          agentId: author ?? 'unknown',
        },
      ]
    }
  })
  appendLedger(projectRoot, {
    commit: 'task-note',
    evidence: `TASK ${kind.toUpperCase()} ${task.id}: ${text}`,
    agentId: author,
    taskId: task.id,
    eventType: 'task_note',
  })
  return task
}

/** Closes this task if it passes its own checks. Other agents' tasks don't count. */
export function closeTask(
  projectRoot: string,
  file: string,
  summary: string,
  agentId?: string
): { gate: CompletionGateResult; task?: TaskFileRecord } {
  const before = JSON.parse(fs.readFileSync(file, 'utf-8'))
  const gate = new AgentProtocol(projectRoot).completionGate(before)
  if (!gate.ok) return { gate }

  const author = agentId ?? getTaskAgentId(before) ?? resolveAgentId()
  const task = updateTaskFile(file, (current) => {
    current.status = 'done'
    current.summary = summary
    current.completedAt = new Date().toISOString()
    current.lastVerifiedRevision = gate.revisionId
    if (author) current.agent = { ...current.agent, id: author, model: author }
  })
  appendLedger(projectRoot, {
    commit: 'task-done',
    evidence: `TASK DONE ${task.id}: ${summary}`,
    agentId: author,
    taskId: task.id,
    revision: gate.revisionId,
    eventType: 'task_done',
  })
  return { gate, task }
}

function decisionFile(projectRoot: string, decisionId: string): string {
  return workspacePath(projectRoot, `.esc/decisions/${safeName(decisionId, '.md')}`)
}

function insertDecisionCard(db: DB, projectRoot: string, id: string, content: string): void {
  const relative = path.relative(projectRoot, decisionFile(projectRoot, id)).replace(/\\/g, '/')
  db.insertCard(id, 'decision', id, content, relative, 1.0)
}

/** The id of what a decision is about. Refuses something that is neither on the map nor a file here. */
function decidedOn(projectRoot: string, target: string): string {
  const found = findNodes(new JsonlStore(projectRoot), target)
  if (found.length === 1) return found[0].id
  if (found.length > 1 || fs.existsSync(workspacePath(projectRoot, target.replace(/^file:/, '')))) return target
  throw new Error(`Nothing on the map is called "${target}". The decision was not saved.`)
}

/** Saves a decision everywhere it is looked up: its own file, the map, search, the task and the history. */
export function recordDecision(
  projectRoot: string,
  input: {
    text: string
    rationale?: string
    on?: string
    reviewIf?: string
    branch?: string
    agentId?: string
  }
): { decisionId: string; file: string; eventId: string; taskId?: string } {
  const { text, rationale, reviewIf, agentId } = input
  const on = input.on && decidedOn(projectRoot, input.on)
  const decisionId = newId('decision')
  const date = new Date().toISOString()
  const file = decisionFile(projectRoot, decisionId)
  const details = [
    rationale && `**Rationale:** ${rationale}`,
    `**Linked node:** ${on || '(none)'}`,
    agentId && `**Agent:** ${agentId}`,
    `**Date:** ${date}`,
    '**Status:** proposed',
    reviewIf && `**Review if:** ${reviewIf}`,
  ].filter(Boolean)
  const content = `# Decision: ${decisionId}\n\n${text}\n\n${details.join('\n')}\n`
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, content)

  if (fs.existsSync(workspacePath(projectRoot, '.esc/config.json'))) {
    const store = new JsonlStore(projectRoot)
    const node: DecisionNode = {
      id: decisionId,
      kind: 'decision',
      text: rationale ? `${text} (${rationale})` : text,
      date,
      status: 'proposed',
      linkedNodes: on ? [on] : [],
      ...(agentId ? { agentId } : {}),
      source: 'declared',
    }
    store.upsertNode(node)
    if (on && store.getNode(on)) {
      store.upsertEdge({ from: decisionId, to: on, kind: 'explains', source: 'declared', resolved: true })
    }
    const dbPath = workspacePath(projectRoot, loadConfig({}, projectRoot).databasePath)
    if (fs.existsSync(dbPath)) {
      const db = new DB(dbPath)
      try {
        insertDecisionCard(db, projectRoot, decisionId, content)
      } finally {
        db.close()
      }
    }
  }

  const target = pickOpenTask(projectRoot, agentId)
  if (target) {
    updateTaskFile(target.file, (task) => {
      task.decisions = [...(task.decisions ?? []), decisionId]
    })
  }

  const eventId = appendLedger(projectRoot, {
    commit: 'decision',
    evidence: [
      `DECISION ${decisionId}: ${text}`,
      rationale && `RATIONALE: ${rationale}`,
      on && `ON: ${on}`,
      reviewIf && `REVIEW IF: ${reviewIf}`,
    ]
      .filter(Boolean)
      .join(' | '),
    branch: input.branch,
    agentId,
    taskId: target?.task.id,
    eventType: 'decision',
  })
  return { decisionId, file, eventId, taskId: target?.task.id }
}

/** Puts saved decisions back into search after the search database was recreated. */
export function restoreDecisionCards(projectRoot: string, db: DB): void {
  const indexed = new Set(db.getCards('decision').map((card) => card.title))
  for (const node of new JsonlStore(projectRoot).getNodes<DecisionNode>('decision')) {
    if (indexed.has(node.id)) continue
    const file = decisionFile(projectRoot, node.id)
    const content = fs.existsSync(file) ? fs.readFileSync(file, 'utf-8') : `# Decision: ${node.id}\n\n${node.text}\n`
    insertDecisionCard(db, projectRoot, node.id, content)
  }
}

/** The task as a brief another person or model can continue from. */
export function renderHandoff(projectRoot: string, task: TaskFileRecord): string {
  const store = new JsonlStore(projectRoot)
  const section = (title: string, items: string[]) => [
    `## ${title}`,
    ...(items.length > 0 ? items.map((item) => `- ${item}`) : ['(none)']),
    '',
  ]
  const by = (agentId: string | undefined) => (agentId && agentId !== 'unknown' ? ` (${agentId})` : '')
  const agent = getTaskAgentId(task)
  return [
    '# Task Handoff',
    '',
    `**Task:** ${task.id}`,
    `**Request:** ${task.request}`,
    `**Status:** ${task.status}`,
    ...(agent ? [`**Agent:** ${agent}`] : []),
    '',
    ...section('Done', task.done ?? []),
    ...section('Next', task.next ?? []),
    ...section('Notes', (task.notes ?? []).map((note) => `${note.text}${by(note.agentId)}`)),
    ...section('Touched Files', task.touchedFiles ?? task.touched ?? []),
    ...section(
      'Decisions',
      (task.decisions ?? []).map((id) => {
        const decision = store.getNode<DecisionNode>(id)
        return decision ? `${decision.text}${by(decision.agentId)} [${id}]` : id
      })
    ),
    ...section('Open Questions', task.openQuestions ?? []),
  ].join('\n')
}
