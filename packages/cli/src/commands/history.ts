import * as path from 'path'
import { Confidence, Ledger, Source, WorkHistoryKind, WorkHistoryService } from '@esc/dictionary'

export interface HistoryOptions {
  target?: string
  agent?: string
  task?: string
  kind?: string
  limit?: number
  json?: boolean
}

export function cmdHistory(options: HistoryOptions = {}): void {
  const root = process.cwd()
  const svc = new WorkHistoryService(root)
  const validKinds: WorkHistoryKind[] = ['ledger', 'revision', 'task', 'decision', 'handoff']
  const kind = options.kind && validKinds.includes(options.kind as WorkHistoryKind)
    ? (options.kind as WorkHistoryKind)
    : undefined

  const report = svc.query({
    target: options.target,
    agentId: options.agent,
    taskId: options.task,
    kind,
    limit: options.limit ?? 30,
  })

  if (options.json) {
    console.log(JSON.stringify(report, null, 2))
    return
  }

  console.log(`=== Esc Agent Work History (${report.total} event(s)) ===`)
  console.log(
    `Breakdown: ledger=${report.countsByKind.ledger}, revisions=${report.countsByKind.revision}, tasks=${report.countsByKind.task}, decisions=${report.countsByKind.decision}, handoffs=${report.countsByKind.handoff}`
  )
  for (const item of report.items) {
    const metaParts: string[] = [item.kind]
    if (item.agentId) metaParts.push(`agent:${item.agentId}`)
    if (item.taskId) metaParts.push(item.taskId)
    console.log(`- [${item.timestamp}] (${metaParts.join(' | ')}) ${item.summary}`)
  }
}

export interface RecordOptions {
  why?: string
  branch?: string
  commit?: string
  agent?: string
  task?: string
}

export function cmdRecord(summary: string, options: RecordOptions = {}): void {
  const root = process.cwd()
  if (!summary || !summary.trim()) {
    console.error('Usage: esc record "<summary>" [--why "<reason>"] [--agent <id>] [--task <taskId>]')
    process.exit(1)
  }
  const ledger = new Ledger(path.join(root, '.esc', 'ledger'))
  const id = ledger.append({
    branch: options.branch ?? 'main',
    commit: options.commit ?? 'agent-session',
    source: Source.Agent,
    confidence: Confidence.High,
    evidence: options.why ? `CHANGE: ${summary} | WHY: ${options.why}` : `CHANGE: ${summary}`,
    agentId: options.agent,
    taskId: options.task,
    eventType: 'record',
  })
  console.log(`Ledger event recorded: ${id}`)
}
