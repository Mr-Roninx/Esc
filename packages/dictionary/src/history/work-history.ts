import * as fs from 'fs'
import * as path from 'path'
import { Ledger } from '../core/ledger'
import { UserError } from '../core/types'
import { JsonlStore } from '../store/jsonl'
import { DecisionNode } from '../model/node-types'

export const WORK_HISTORY_KINDS = ['ledger', 'revision', 'task', 'decision', 'handoff'] as const
export type WorkHistoryKind = (typeof WORK_HISTORY_KINDS)[number]

/** Checks filters that arrive as text. Says what is wrong instead of ignoring a filter it does not know. */
export function readHistoryFilter(kind?: string | null, limit?: string | number | null): Pick<WorkHistoryFilter, 'kind' | 'limit'> {
  const known = WORK_HISTORY_KINDS.find((name) => name === kind)
  if (kind && !known) throw new UserError(`Unknown kind "${kind}". Use one of: ${WORK_HISTORY_KINDS.join(', ')}.`)
  if (limit === undefined || limit === null || limit === '') return { kind: known }
  const count = Number(limit)
  if (!Number.isSafeInteger(count) || count < 1) throw new UserError('The limit must be a whole number of 1 or more.')
  return { kind: known, limit: count }
}

export interface WorkHistoryEntry {
  id: string
  kind: WorkHistoryKind
  timestamp: string
  tsMs: number
  summary: string
  agentId?: string
  taskId?: string
  revision?: string | number
  details?: Record<string, unknown>
}

export interface WorkHistoryFilter {
  target?: string
  agentId?: string
  taskId?: string
  kind?: WorkHistoryKind
  limit?: number
}

export interface WorkHistoryReport {
  total: number
  countsByKind: Record<WorkHistoryKind, number>
  items: WorkHistoryEntry[]
}

/**
 * Aggregates chronological coding agent work history across ledger events,
 * graph revisions, task lifecycles, architectural decisions, and job handoffs.
 */
export class WorkHistoryService {
  private readonly projectRoot: string

  constructor(projectRoot: string = process.cwd()) {
    this.projectRoot = path.resolve(projectRoot)
  }

  query(filter: WorkHistoryFilter = {}): WorkHistoryReport {
    const entries: WorkHistoryEntry[] = []
    const countsByKind: Record<WorkHistoryKind, number> = {
      ledger: 0,
      revision: 0,
      task: 0,
      decision: 0,
      handoff: 0,
    }

    // 1. Authored Ledger events (.esc/ledger/events.jsonl)
    const ledger = new Ledger(path.join(this.projectRoot, '.esc', 'ledger'))
    const ledgerEvents = ledger.replay()
    const decisionAgentFromLedger = new Map<string, string>()
    for (const ev of ledgerEvents) {
      if (ev.eventType === 'decision' && ev.agentId) {
        const match = ev.evidence.match(/DECISION\s+(decision:[^\s:]+):/)
        if (match) decisionAgentFromLedger.set(match[1], ev.agentId)
      }
      entries.push({
        id: ev.id,
        kind: 'ledger',
        timestamp: new Date(ev.ts).toISOString(),
        tsMs: ev.ts,
        summary: ev.evidence,
        agentId: ev.agentId,
        taskId: ev.taskId,
        revision: ev.revision,
        details: { branch: ev.branch, commit: ev.commit, source: ev.source, eventType: ev.eventType },
      })
    }

    // 2. Canonical Graph Revisions (.esc/history/revisions.jsonl)
    const store = new JsonlStore(this.projectRoot)
    for (const rev of store.getRevisions()) {
      const tsMs = Date.parse(rev.timestamp) || 0
      entries.push({
        id: rev.id,
        kind: 'revision',
        timestamp: rev.timestamp,
        tsMs,
        summary: `Graph ${rev.id} (${rev.changedNodeCount} changed, commit ${rev.gitCommit})`,
        revision: rev.id,
        details: { changedNodeCount: rev.changedNodeCount, gitCommit: rev.gitCommit },
      })
    }

    // 3. Decisions (.esc/graph/nodes.jsonl decision nodes)
    const decisionsDir = path.join(this.projectRoot, '.esc', 'decisions')
    for (const dec of store.getNodes<DecisionNode>('decision')) {
      const tsMs = Date.parse(dec.date) || 0
      let decAgent = dec.agentId ?? decisionAgentFromLedger.get(dec.id)
      if (!decAgent) {
        const mdPath = path.join(decisionsDir, `${dec.id.replace(/[^a-zA-Z0-9_-]/g, '_')}.md`)
        if (fs.existsSync(mdPath)) {
          const md = fs.readFileSync(mdPath, 'utf-8')
          const agentMatch = md.match(/\*\*Agent:\*\*\s*(.+)/)
          if (agentMatch?.[1]?.trim()) decAgent = agentMatch[1].trim()
        }
      }
      entries.push({
        id: dec.id,
        kind: 'decision',
        timestamp: dec.date,
        tsMs,
        summary: dec.text,
        agentId: decAgent && decAgent !== 'unknown' ? decAgent : undefined,
        details: { status: dec.status, linkedNodes: dec.linkedNodes },
      })
    }

    // 4. Durable coordinator task events (.esc/tasks/events.jsonl) & task records (.esc/tasks/*.json)
    const tasksDir = path.join(this.projectRoot, '.esc', 'tasks')
    const eventsPath = path.join(tasksDir, 'events.jsonl')
    if (fs.existsSync(eventsPath)) {
      for (const raw of fs.readFileSync(eventsPath, 'utf-8').split('\n')) {
        const line = raw.trim()
        if (!line) continue
        try {
          const tev = JSON.parse(line)
          entries.push({
            id: tev.eventId,
            kind: 'task',
            timestamp: tev.timestamp,
            tsMs: Date.parse(tev.timestamp) || 0,
            summary: `Task ${tev.taskId} ${tev.eventType}: ${tev.fromStatus ?? 'none'} -> ${tev.toStatus}`,
            agentId: tev.actor?.id,
            taskId: tev.taskId,
            revision: tev.baseRevision,
            details: { touchedPaths: tev.touchedPaths, evidenceRefs: tev.evidenceRefs },
          })
        } catch {
          // ignore malformed line
        }
      }
    }
    if (fs.existsSync(tasksDir)) {
      for (const f of fs.readdirSync(tasksDir)) {
        if (!f.endsWith('.json')) continue
        try {
          const t = JSON.parse(fs.readFileSync(path.join(tasksDir, f), 'utf-8'))
          const ts = t.completedAt || t.agent?.started || new Date(0).toISOString()
          entries.push({
            id: t.id,
            kind: 'task',
            timestamp: ts,
            tsMs: Date.parse(ts) || 0,
            summary: `Task ${t.id} [${t.status}]: ${t.summary || t.request}`,
            agentId: (() => {
              const id = t.agent?.id ?? t.agent?.model
              return id && id !== 'unknown' ? id : undefined
            })(),
            taskId: t.id,
            revision: t.lastVerifiedRevision,
            details: { touchedFiles: t.touchedFiles ?? t.touched ?? [], decisions: t.decisions ?? [], notes: t.notes ?? [] },
          })
        } catch {
          // ignore corrupt task json
        }
      }
    }

    // 5. Job Handoff Artifacts (.esc/ledger/handoffs/*.json)
    const handoffsDir = path.join(this.projectRoot, '.esc', 'ledger', 'handoffs')
    if (fs.existsSync(handoffsDir)) {
      for (const f of fs.readdirSync(handoffsDir)) {
        if (!f.endsWith('.json')) continue
        try {
          const h = JSON.parse(fs.readFileSync(path.join(handoffsDir, f), 'utf-8'))
          const ts = h.completedAt || new Date(0).toISOString()
          entries.push({
            id: `handoff:${h.claimId}`,
            kind: 'handoff',
            timestamp: ts,
            tsMs: Date.parse(ts) || 0,
            summary: `Handoff ${h.claimId}: ${h.notes || ''}`.trim(),
            details: { outputs: h.outputs ?? [], contracts: h.contracts ?? {} },
          })
        } catch {
          // ignore corrupt handoff json
        }
      }
    }

    // Filter
    const needle = filter.target?.toLowerCase()
    const filtered = entries.filter((item) => {
      if (filter.kind && item.kind !== filter.kind) return false
      if (filter.agentId && item.agentId !== filter.agentId) return false
      if (filter.taskId && item.taskId !== filter.taskId) return false
      if (needle) {
        const hay = `${item.id} ${item.summary} ${item.agentId ?? ''} ${item.taskId ?? ''} ${JSON.stringify(item.details ?? {})}`.toLowerCase()
        if (!hay.includes(needle)) return false
      }
      return true
    })

    for (const item of filtered) {
      countsByKind[item.kind]++
    }

    filtered.sort((a, b) => a.tsMs - b.tsMs || a.id.localeCompare(b.id))
    const limit = Math.max(1, filter.limit ?? 50)
    return {
      total: filtered.length,
      countsByKind,
      items: filtered.slice(-limit),
    }
  }
}
