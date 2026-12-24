import * as fs from 'fs'
import * as path from 'path'
import { JsonlStore } from '../store/jsonl'
import { fileHash } from '../core/hashing'
import { isFileNode, FileNode, FlowNode } from '../model/node-types'
import { SecurityAuthorizer } from '../security/authorizer'
import type { Edge } from '../model/edge-types'


export type RepairState = 'detected' | 'repair_pending' | 'repaired' | 'requires_review'

export interface RepairIssue {
  id: string
  type: 'dangling_edge' | 'stale_card' | 'disconnected_flow'
  target: string
  description: string
  suggestedAction: 'prune' | 'refresh' | 'review' | 'clean'
  state: RepairState
  edge?: Edge
}

export interface RepairReport {
  state: RepairState
  totalIssues: number
  prunedEdges: number
  refreshedCards: number
  flaggedForReview: string[]
  details: string[]
  /** Files changed or were deleted since the last update, so one has to run to finish the repair. */
  needsUpdate: boolean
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
      // An unresolved link names something outside the project, such as a component of a package.
      // It is only broken when it points to a file, because every file is on the map.
      const toExists = nodeIds.has(edge.to) || (!edge.resolved && !edge.to.startsWith('file:'))

      if (!fromExists || !toExists) {
        issues.push({
          id: `issue:edge:${edge.from}->${edge.to}->${edge.kind}`,
          type: 'dangling_edge',
          target: `${edge.from} -> ${edge.to} (${edge.kind})`,
          description: `Edge points to nonexistent node: ${!fromExists ? edge.from : edge.to}`,
          suggestedAction: 'prune',
          state: 'detected',
          edge,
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
    const needsUpdate = issues.some((issue) => issue.type === 'stale_card')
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
        needsUpdate,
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
        needsUpdate,
      }
    }

    // Perform Repairs
    for (const issue of issues) {
      if (issue.type === 'dangling_edge') {
        const { edge } = issue
        if (!edge) continue
        this.store.deleteEdge(edge.from, edge.to, edge.kind)
        prunedEdges++
        details.push(`Pruned dangling edge: ${edge.from} -> ${edge.to} (${edge.kind})`)
      } else if (issue.type === 'stale_card') {
        // What the file holds only changes on the map when an update runs
        const fileNode = this.store.getNode<FileNode>(issue.target)
        if (issue.suggestedAction === 'refresh' && fileNode && isFileNode(fileNode)) {
          this.store.upsertNode({ ...fileNode, hash: '' })
          refreshedCards++
          details.push(`Changed since the last update, will be read again: ${fileNode.path}`)
        } else {
          const edges = this.store.getEdges().filter((e) => e.from === issue.target || e.to === issue.target)
          this.store.deleteEdges(edges)
          this.store.deleteNode(issue.target)
          prunedEdges += edges.length
          details.push(`Pruned deleted file card and ${edges.length} edge(s): ${issue.target.replace(/^file:/, '')}`)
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
      needsUpdate,
    }
  }
}
