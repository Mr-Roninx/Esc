
import * as path from 'path'
import { ErrorTaxonomy } from '../core/errorTaxonomy'
import { JsonlStore } from '../store/jsonl'

export interface GraphDiffResult {
  fromRevision: string
  toRevision: string
  addedNodes: { id: string; kind: string }[]
  removedNodes: { id: string; kind: string }[]
  modifiedNodes: { id: string; kind: string }[]
  addedEdges: { from: string; to: string; kind: string }[]
  removedEdges: { from: string; to: string; kind: string }[]
  totalChanges: number
  summary: string
}

export class GraphDiffEngine {
  private readonly projectRoot: string
  private readonly store: JsonlStore

  constructor(projectRoot: string = process.cwd(), store?: JsonlStore) {
    this.projectRoot = path.resolve(projectRoot)
    this.store = store ?? new JsonlStore(this.projectRoot)
  }

  public diff(fromRev?: string, toRev?: string): GraphDiffResult {
    const revisions = this.store.getRevisions()
    for (const id of [fromRev, toRev]) {
      if (id && !['HEAD', 'rev-0'].includes(id) && !revisions.some((revision) => revision.id === id)) {
        throw ErrorTaxonomy.user(`There is no version "${id}". The newest is ${revisions.at(-1)?.id ?? 'rev-0'}.`)
      }
    }
    const from = fromRev ?? (revisions.length > 1 ? revisions[revisions.length - 2].id : revisions[0]?.id ?? 'rev-0')
    const to = toRev ?? (revisions.length > 0 ? revisions[revisions.length - 1].id : 'HEAD')

    let changes = this.store.getChangesSince(from)
    if (toRev && toRev !== 'HEAD') {
      const toIdx = revisions.findIndex((r) => r.id === toRev)
      if (toIdx >= 0) {
        const revIndexById = new Map(revisions.map((r, i) => [r.id, i]))
        changes = changes.filter((c) => {
          const idx = revIndexById.get(c.revisionId)
          return idx === undefined || idx <= toIdx
        })
      }
    }

    const addedNodes: { id: string; kind: string }[] = []
    const removedNodes: { id: string; kind: string }[] = []
    const modifiedNodes: { id: string; kind: string }[] = []
    const addedEdges: { from: string; to: string; kind: string }[] = []
    const removedEdges: { from: string; to: string; kind: string }[] = []

    for (const c of changes) {
      if (c.nodeId.includes('->')) {
        // Edge change
        const [fromNode, toNode, edgeKind] = c.nodeId.split('->')
        if (c.action === 'added') {
          addedEdges.push({ from: fromNode, to: toNode, kind: edgeKind || 'depends_on' })
        } else if (c.action === 'removed') {
          removedEdges.push({ from: fromNode, to: toNode, kind: edgeKind || 'depends_on' })
        }
      } else {
        // Node change
        const kind = c.nodeId.split(':')[0] || 'node'
        if (c.action === 'added') {
          addedNodes.push({ id: c.nodeId, kind })
        } else if (c.action === 'removed') {
          removedNodes.push({ id: c.nodeId, kind })
        } else {
          modifiedNodes.push({ id: c.nodeId, kind })
        }
      }
    }

    const totalChanges =
      addedNodes.length +
      removedNodes.length +
      modifiedNodes.length +
      addedEdges.length +
      removedEdges.length

    const summary = `Diff from ${from} to ${to}: +${addedNodes.length}/-${removedNodes.length} nodes, +${addedEdges.length}/-${removedEdges.length} edges`

    return {
      fromRevision: from,
      toRevision: to,
      addedNodes,
      removedNodes,
      modifiedNodes,
      addedEdges,
      removedEdges,
      totalChanges,
      summary,
    }
  }
}
