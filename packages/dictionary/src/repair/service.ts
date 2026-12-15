import * as fs from 'fs'
import * as path from 'path'
import { JsonlStore } from '../store/jsonl'
import { fileHash } from '../core/hashing'
import { isFileNode, FileNode, FlowNode } from '../model/node-types'
import { SecurityAuthorizer } from '../security/authorizer'
import { DB } from '../store/db'


export type RepairState = 'detected' | 'repair_pending' | 'repaired' | 'requires_review'

export interface RepairIssue {
  id: string
  type: 'dangling_edge' | 'stale_card' | 'disconnected_flow'
  target: string
  description: string
  suggestedAction: 'prune' | 'refresh' | 'review' | 'clean'
  state: RepairState
}

export interface RepairReport {
  state: RepairState
  totalIssues: number
  prunedEdges: number
  refreshedCards: number
  flaggedForReview: string[]
  details: string[]
}

export class GraphRepairService {
  private readonly projectRoot: string
  private readonly store: JsonlStore

  constructor(projectRoot: string = process.cwd(), store?: JsonlStore) {
    this.projectRoot = path.resolve(projectRoot)
    this.store = store ?? new JsonlStore(this.projectRoot)
  }

  public detectIssues(): RepairIssue[] {
    const issues: RepairIssue[] = []
    const allEdges = this.store.getEdges()
    const allNodes = this.store.getNodes()
    const nodeIds = new Set(allNodes.map((n) => n.id))

    // 1. Dangling edge check
    for (const edge of allEdges) {
      const fromExists = nodeIds.has(edge.from)
      const toExists = nodeIds.has(edge.to)

      if (!fromExists || !toExists) {
        issues.push({
          id: `issue:edge:${edge.from}->${edge.to}->${edge.kind}`,
          type: 'dangling_edge',
          target: `${edge.from} -> ${edge.to} (${edge.kind})`,
          description: `Edge points to nonexistent node: ${!fromExists ? edge.from : edge.to}`,
          suggestedAction: 'prune',
          state: 'detected',
        })
      }
    }

    // 2. Stale card check
    const fileNodes = allNodes.filter(isFileNode)
    for (const f of fileNodes) {
      const fullPath = SecurityAuthorizer.assertPathContained(this.projectRoot, f.path)
      if (fs.existsSync(fullPath)) {
        const diskHash = fileHash(fullPath)
        if (f.hash && diskHash !== f.hash) {
          issues.push({
            id: `issue:stale:${f.id}`,
            type: 'stale_card',
            target: f.id,
            description: `File card hash (${f.hash.slice(0, 8)}) is out of sync with disk content (${diskHash.slice(0, 8)})`,
            suggestedAction: 'refresh',
            state: 'detected',
          })
        }
      } else {
        issues.push({
          id: `issue:missing:${f.id}`,
          type: 'stale_card',
          target: f.id,
          description: `File card points to deleted file: ${f.path}`,
          suggestedAction: 'clean',
          state: 'detected',
        })
      }
    }

    // 3. Disconnected flows
    const flows = this.store.getNodes<FlowNode>('flow')
    for (const flow of flows) {
      if (!flow.steps || flow.steps.length === 0) {
        issues.push({
          id: `issue:flow:${flow.id}`,
          type: 'disconnected_flow',
          target: flow.id,
          description: `Logic flow has no steps defined`,
          suggestedAction: 'review',
          state: 'requires_review',
        })
      }
    }

    return issues
  }

  public repair(options: { dryRun?: boolean; auto?: boolean } = {}): RepairReport {
    const issues = this.detectIssues()
    let prunedEdges = 0
    let refreshedCards = 0
    const flaggedForReview: string[] = []
    const details: string[] = []

    if (issues.length === 0) {
      return {
        state: 'repaired',
        totalIssues: 0,
        prunedEdges: 0,
        refreshedCards: 0,
        flaggedForReview: [],
        details: ['Graph is clean and healthy. No dangling references or stale cards found.'],
      }
    }

    if (options.dryRun) {
      return {
        state: 'repair_pending',
        totalIssues: issues.length,
        prunedEdges: issues.filter((i) => i.type === 'dangling_edge' && i.suggestedAction === 'prune').length,
        refreshedCards: issues.filter((i) => i.suggestedAction === 'refresh').length,
        flaggedForReview: issues.filter((i) => i.suggestedAction === 'review').map((i) => i.target),
        details: issues.map((i) => `[${i.suggestedAction.toUpperCase()}] ${i.description}`),
      }
    }

    // Perform Repairs
    for (const issue of issues) {
      if (issue.type === 'dangling_edge') {
        const raw = issue.id.replace(/^issue:edge:/, '')
        const parts = raw.split('->')
        if (parts.length >= 2) {
          const from = parts[0]
          const to = parts[1]
          const kind = parts[2]
          const edge = this.store
            .getEdges()
            .find((e) => e.from === from && e.to === to && (!kind || e.kind === kind))
          if (edge) {
            this.store.deleteEdge(edge.from, edge.to, edge.kind)
            prunedEdges++
            details.push(`Pruned dangling edge: ${from} -> ${to} (${edge.kind})`)
          }
        }
      } else if (issue.type === 'stale_card') {
        const fileNode = this.store.getNode<FileNode>(issue.target)
        if (fileNode && isFileNode(fileNode)) {
          const fullPath = SecurityAuthorizer.assertPathContained(this.projectRoot, fileNode.path)
          if (fs.existsSync(fullPath)) {
            fileNode.hash = fileHash(fullPath)
            fileNode.lastAnalyzed = new Date().toISOString()
            this.store.upsertNode(fileNode)
            refreshedCards++
            details.push(`Refreshed stale card hash for: ${fileNode.path}`)

            // Keep SQLite files & FTS projection aligned if DB exists
            const dbPath = path.join(this.projectRoot, '.esc', 'database.sqlite')
            if (fs.existsSync(dbPath)) {
              try {
                const db = new DB(dbPath)
                try {
                  const stat = fs.statSync(fullPath)
                  db.insertFile(fileNode.hash, fileNode.path, stat.size, stat.mtimeMs, 'indexed')
                  const summary = `${fileNode.path} ${fileNode.purpose?.text || ''} ${(fileNode.exports || []).map((e) => e.name).join(' ')}`.trim()
                  db.insertCard(fileNode.id, 'file', path.basename(fileNode.path), summary, fileNode.hash, 1.0)
                } finally {
                  db.close()
                }
              } catch {
                // Non-fatal SQLite sync error
              }
            }
          } else {
            const danglingEdges = this.store
              .getEdges()
              .filter((e) => e.from === fileNode.id || e.to === fileNode.id)
              .map((e) => ({ from: e.from, to: e.to, kind: e.kind }))
            if (danglingEdges.length > 0) {
              this.store.deleteEdges(danglingEdges)
              prunedEdges += danglingEdges.length
            }
            this.store.deleteNode(fileNode.id)
            details.push(`Pruned deleted file card and ${danglingEdges.length} edge(s): ${fileNode.path}`)
          }
        }
      } else if (issue.type === 'disconnected_flow') {
        flaggedForReview.push(issue.target)
        details.push(`Flagged disconnected flow for human review: ${issue.target}`)
      }
    }

    const finalState: RepairState = flaggedForReview.length > 0 ? 'requires_review' : 'repaired'

    return {
      state: finalState,
      totalIssues: issues.length,
      prunedEdges,
      refreshedCards,
      flaggedForReview,
      details,
    }
  }
}
