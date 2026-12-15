import * as fs from 'fs'
import * as path from 'path'
import * as crypto from 'crypto'
import { DB, DecisionNode, JsonlStore, Ledger, Source, Confidence } from '@esc/dictionary'
import { findOpenTask } from './task-utils'

interface DecideOptions {
  on?: string
  agent?: string
}

export function cmdDecide(text: string, options: DecideOptions = {}): void {
  const projectRoot = process.cwd()
  const decisionsDir = path.join(projectRoot, '.esc', 'decisions')

  fs.mkdirSync(decisionsDir, { recursive: true })

  const decisionId = `decision:${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`
  const safeName = `${decisionId.replace(/[^a-zA-Z0-9_-]/g, '_')}.md`
  const decisionFile = path.join(decisionsDir, safeName)
  const dateIso = new Date().toISOString()
  const linked = options.on ? [options.on] : []
  const agentId =
    options.agent?.trim() ||
    process.env.ESC_AGENT_ID?.trim() ||
    process.env.ESC_AGENT_MODEL?.trim() ||
    undefined

  const agentLine = agentId ? `**Agent:** ${agentId}\n` : ''
  const content = `# Decision: ${decisionId}\n\n${text}\n\n**Linked node:** ${options.on ?? '(none)'}\n${agentLine}**Date:** ${dateIso}\n**Status:** proposed\n`

  fs.writeFileSync(decisionFile, content)

  // Persist into canonical JsonlStore living memory graph
  if (fs.existsSync(path.join(projectRoot, '.esc', 'config.json'))) {
    const store = new JsonlStore(projectRoot)
    const decisionNode: DecisionNode = {
      id: decisionId,
      kind: 'decision',
      text,
      date: dateIso,
      status: 'proposed',
      linkedNodes: linked,
      ...(agentId ? { agentId } : {}),
      source: 'declared',
    }
    store.upsertNode(decisionNode)
    if (options.on && store.getNode(options.on)) {
      store.upsertEdge({
        from: decisionId,
        to: options.on,
        kind: 'explains',
        source: 'declared',
        resolved: true,
      })
    }

    const dbPath = path.join(projectRoot, '.esc', 'database.sqlite')
    if (fs.existsSync(dbPath)) {
      const db = new DB(dbPath)
      try {
        db.insertCard(decisionId, 'decision', decisionId, content, path.relative(projectRoot, decisionFile).replace(/\\/g, '/'), 1.0)
      } finally {
        db.close()
      }
    }
  }

  // Also link to an open task (matching agent first) and log attributed ledger history
  const tasksDir = path.join(projectRoot, '.esc', 'tasks')
  const taskFile = findOpenTask(tasksDir, agentId) ?? findOpenTask(tasksDir)
  let linkedTaskId: string | undefined
  if (taskFile) {
    const task = JSON.parse(fs.readFileSync(taskFile, 'utf-8'))
    linkedTaskId = task.id
    task.decisions = task.decisions || []
    task.decisions.push(decisionId)
    fs.writeFileSync(taskFile, JSON.stringify(task, null, 2))
  }

  new Ledger(path.join(projectRoot, '.esc', 'ledger')).append({
    branch: 'main',
    commit: 'decision',
    source: Source.Agent,
    confidence: Confidence.High,
    evidence: `DECISION ${decisionId}: ${text}${options.on ? ` | ON: ${options.on}` : ''}`,
    agentId,
    taskId: linkedTaskId,
    eventType: 'decision',
  })

  console.log(`Decision recorded: ${decisionId}`)
  console.log(`File: ${decisionFile}`)
}
