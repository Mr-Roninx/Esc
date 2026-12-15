import { renderCrossLayerFlowchart } from './flowchart'

export type GraphLayer = 'frontend' | 'api' | 'backend'

export type NodeKind3D =
  | 'page'
  | 'component'
  | 'element'
  | 'value'
  | 'route'
  | 'guard'
  | 'service'
  | 'model'
  | 'column'
  | 'env'
  | 'flow'

export interface GraphNode3D {
  id: string
  layer: GraphLayer
  type: NodeKind3D
  label: string
  coordinates: { x: number; y: number; z: number }
  filePath: string
  line: number
  metadata: Record<string, unknown>
}

export type EdgeKind3D =
  | 'contains'
  | 'renders'
  | 'triggers'
  | 'calls'
  | 'handles'
  | 'reads'
  | 'writes'
  | 'guards'
  | 'depends'
  | 'import'

export interface GraphEdge3D {
  from: string
  to: string
  kind: EdgeKind3D
  label?: string
}

export interface GraphNode {
  id: string
  type: string
  label: string
  metadata: Record<string, unknown>
}

export interface GraphEdge {
  from: string
  to: string
  kind: string
}

export class Graph {
  private nodes: Map<string, GraphNode3D> = new Map()
  private edges: Map<string, GraphEdge3D> = new Map()

  // Standard 2D / backwards compatible methods
  addNode(node: GraphNode): void {
    const layer: GraphLayer =
      node.type === 'page' || node.type === 'component' || node.type === 'element' || node.type === 'value'
        ? 'frontend'
        : node.type === 'route' || node.type === 'guard'
        ? 'api'
        : 'backend'

    const z = layer === 'frontend' ? 0 : layer === 'api' ? 1 : 2
    let hash = 0
    for (let i = 0; i < node.id.length; i++) {
      hash = (hash * 31 + node.id.charCodeAt(i)) >>> 0
    }
    this.addNode3D({
      id: node.id,
      layer,
      type: (node.type as any) || 'component',
      label: node.label || node.id,
      coordinates: { x: hash % 100, y: Math.floor(hash / 100) % 100, z },
      filePath: (node.metadata?.file as string) || '',
      line: (node.metadata?.line as number) || 0,
      metadata: node.metadata || {},
    })
  }

  removeNode(id: string): void {
    this.nodes.delete(id)
    for (const [key, edge] of this.edges) {
      if (edge.from === id || edge.to === id) {
        this.edges.delete(key)
      }
    }
  }

  addEdge(edge: GraphEdge): void {
    this.addEdge3D({
      from: edge.from,
      to: edge.to,
      kind: (edge.kind as EdgeKind3D) || 'depends',
    })
  }

  getNode(id: string): GraphNode3D | undefined {
    return this.nodes.get(id)
  }

  getAllNodes(): GraphNode3D[] {
    return Array.from(this.nodes.values())
  }

  getAllEdges(): GraphEdge3D[] {
    return Array.from(this.edges.values())
  }

  getNeighbors(id: string, kind?: string): GraphEdge3D[] {
    const results: GraphEdge3D[] = []
    for (const [, edge] of this.edges) {
      if (edge.from === id && (!kind || edge.kind === kind)) {
        results.push(edge)
      }
    }
    return results
  }

  // 3D Graph Specific Methods
  addNode3D(node: GraphNode3D): void {
    this.nodes.set(node.id, node)
  }

  addEdge3D(edge: GraphEdge3D): void {
    const key = `${edge.from}->${edge.to}->${edge.kind}`
    this.edges.set(key, edge)
  }

  getNodesByLayer(layer: GraphLayer): GraphNode3D[] {
    return Array.from(this.nodes.values()).filter((n) => n.layer === layer)
  }

  // Trace full 3D end-to-end chain from UI element or Page down to Database
  findNodeFlexible(query: string): GraphNode3D | undefined {
    const direct = this.nodes.get(query)
    if (direct) return direct

    const q = query.toLowerCase()
    const allEdges = Array.from(this.edges.values())
    const outgoingCount = new Map<string, number>()
    for (const edge of allEdges) {
      outgoingCount.set(edge.from, (outgoingCount.get(edge.from) ?? 0) + 1)
    }

    const candidates = Array.from(this.nodes.values()).filter(
      (n) =>
        n.id.toLowerCase().includes(q) ||
        n.label.toLowerCase().includes(q) ||
        n.filePath.toLowerCase().includes(q)
    )
    candidates.sort((a, b) => {
      const aOut = outgoingCount.get(a.id) ?? 0
      const bOut = outgoingCount.get(b.id) ?? 0
      if ((bOut > 0 ? 1 : 0) !== (aOut > 0 ? 1 : 0)) return bOut - aOut
      const typeRank = (t: string) =>
        t === 'page' ? 5 : t === 'component' ? 4 : t === 'route' ? 3 : t === 'element' ? 2 : t === 'service' ? 1 : 0
      const tr = typeRank(b.type) - typeRank(a.type)
      if (tr !== 0) return tr
      const exactA = a.label.toLowerCase() === q ? 1 : 0
      const exactB = b.label.toLowerCase() === q ? 1 : 0
      if (exactB !== exactA) return exactB - exactA
      return bOut - aOut
    })
    return candidates[0]
  }

  traceEndToEnd(fromId: string): Array<{
    layer: GraphLayer
    label: string
    type: string
    detail?: string
  }> {
    const chain: Array<{
      layer: GraphLayer
      label: string
      type: string
      detail?: string
    }> = []

    const allEdges = Array.from(this.edges.values())
    const outgoingCount = new Map<string, number>()
    for (const edge of allEdges) {
      outgoingCount.set(edge.from, (outgoingCount.get(edge.from) ?? 0) + 1)
    }

    const startNode = this.findNodeFlexible(fromId)
    if (!startNode) return chain

    chain.push({
      layer: startNode.layer,
      label: startNode.label,
      type: startNode.type,
      detail: `${startNode.filePath}:${startNode.line}`,
    })

    const edgePriority = (kind: string): number => {
      switch (kind) {
        case 'triggers':
          return 7
        case 'invokes':
          return 6
        case 'calls':
          return 5
        case 'reads':
        case 'writes':
          return 4
        case 'renders':
        case 'imports':
          return 3
        case 'uses':
        case 'exposes':
          return 2
        default:
          return 1
      }
    }

    // BFS across 3D graph preserving edge-priority ordering so cross-layer Z=0 -> Z=1 -> Z=2 paths expand
    const visited = new Set<string>([startNode.id])
    const queue: string[] = [startNode.id]

    while (queue.length > 0 && chain.length < 30) {
      const currentId = queue.shift()!
      const currNode = this.nodes.get(currentId)
      const outgoing = allEdges
        .filter((e) => e.from === currentId && !visited.has(e.to))
        .sort((a, b) => {
          const pr = edgePriority(b.kind) - edgePriority(a.kind)
          if (pr !== 0) return pr
          return (outgoingCount.get(b.to) ?? 0) - (outgoingCount.get(a.to) ?? 0)
        })

      // Bridge Z=1 route nodes to same-file backend symbols/edges when exposes comes from file:* -> route:*
      if (outgoing.length === 0 && currNode && (currNode.type === 'route' || currNode.layer === 'api') && currNode.filePath) {
        const cleanFile = currNode.filePath.replace(/^file:/, '').toLowerCase()
        for (const e of allEdges) {
          if (visited.has(e.to)) continue
          const edgeFile = e.from.replace(/^file:/, '').split('#')[0].toLowerCase()
          if (edgeFile === cleanFile && (e.kind === 'calls' || e.kind === 'writes' || e.kind === 'reads')) {
            outgoing.push(e)
          }
        }
      }

      for (const nextEdge of outgoing) {
        const targetNode = this.nodes.get(nextEdge.to)
        if (!targetNode) continue
        visited.add(nextEdge.to)
        chain.push({
          layer: targetNode.layer,
          label: `${nextEdge.kind} -> ${targetNode.label}`,
          type: targetNode.type,
          detail: `${targetNode.filePath}:${targetNode.line}`,
        })
        queue.push(targetNode.id)
      }
    }

    return chain
  }

  generateFlowchartForTrace(fromId: string): string {
    const chain = this.traceEndToEnd(fromId)
    if (chain.length === 0) {
      return `No connected 3D flow found for: ${fromId}`
    }
    return renderCrossLayerFlowchart(chain)
  }

  findPath(from: string, to: string, maxDepth: number = 6): string[] | null {
    const startId = this.findNodeFlexible(from)?.id ?? from
    const targetId = this.findNodeFlexible(to)?.id ?? to
    if (startId === targetId) return [startId]
    const visited = new Set<string>([startId])
    const queue: Array<{ node: string; path: string[] }> = [{ node: startId, path: [startId] }]

    while (queue.length > 0) {
      const { node, path: currentPath } = queue.shift()!
      if (node === targetId) return currentPath
      if (currentPath.length >= maxDepth) continue

      const neighbors = this.getNeighbors(node)
      for (const neighbor of neighbors) {
        if (!visited.has(neighbor.to)) {
          visited.add(neighbor.to)
          queue.push({ node: neighbor.to, path: [...currentPath, neighbor.to] })
        }
      }
    }

    return null
  }
}