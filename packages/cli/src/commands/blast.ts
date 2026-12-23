import { loadConfig, Config } from '../config'
import { DB, JsonlStore, CrossStackImpactAnalyzer, type FileNode, type SymbolNode } from '@esc/dictionary'
import { renderCrossPlaneDiagram } from '../interface/visualizer'

export interface BlastRadiusResult {
  rootNode: any
  impactedFrontend: any[]
  impactedApi: any[]
  impactedBackend: any[]
  totalImpactCount: number
  /** How many of them use the target itself. */
  directCount?: number
  /** The names declared in the target, when it is a file. */
  contains?: string[]
  mermaid: string
  crossStackReport?: any
}

/**
 * Finds the node a query refers to: an exact id, name or path first, then the last part of an id
 * or path (`User` in `symbol:src/user.ts#User`), then any substring. Ties keep graph order.
 */
export function findBestMatch<T>(
  items: readonly T[],
  query: string,
  fieldsOf: (item: T) => Array<string | undefined>
): T | undefined {
  const q = query.toLowerCase()
  let best: T | undefined
  let bestRank = Infinity
  for (const item of items) {
    for (const field of fieldsOf(item)) {
      if (!field) continue
      const value = field.toLowerCase()
      if (!value.includes(q)) continue
      const rank =
        field === query ? 0 : value === q ? 1 : /[#/:]$/.test(value.slice(0, -q.length)) && value.endsWith(q) ? 2 : 3
      if (rank < bestRank) {
        best = item
        bestRank = rank
      }
    }
    if (bestRank === 0) break
  }
  return best
}

export function computeBlastRadius(query: string, db: DB, projectRoot: string = process.cwd()): BlastRadiusResult | null {
  const store = new JsonlStore(projectRoot)
  const canonicalEdges = store.getEdges()

  // First, if canonical store has edges, attempt fullstack CrossStackImpactAnalyzer traversal
  if (canonicalEdges.length > 0) {
    const nodes = store.getNodes()
    let matchedNode = findBestMatch(nodes, query, (n: any) => [n.id, n.path])

    if (!matchedNode) {
      matchedNode =
        store.getNode(`symbol:${query}`) ??
        store.getNode(`file:${query}`) ??
        store.getNode(`endpoint:${query}`) ??
        store.getNode(`table:${query}`)
    }

    if (matchedNode) {
      const analyzer = new CrossStackImpactAnalyzer(store)
      const report = analyzer.analyze(matchedNode.id, { maxDepth: 3 })

      const classifyNodePlane = (id: string, kind: string): 0 | 1 | 2 => {
        // A symbol belongs to the plane of the file it is in: drop the #name part
        const lowerId = id.toLowerCase().split('#')[0]
        if (
          kind === 'route' ||
          kind === 'contract' ||
          lowerId.startsWith('route:') ||
          lowerId.startsWith('endpoint:') ||
          lowerId.includes('/api/') ||
          lowerId.includes('/routes/')
        ) {
          return 1
        }
        if (
          kind === 'component' ||
          kind === 'page' ||
          lowerId.startsWith('component:') ||
          lowerId.startsWith('page:') ||
          lowerId.endsWith('.tsx') ||
          lowerId.endsWith('.jsx') ||
          lowerId.includes('/components/') ||
          lowerId.includes('/ui/')
        ) {
          return 0
        }
        return 2
      }

      const seenZ0 = new Set<string>()
      const seenZ1 = new Set<string>()
      const seenZ2 = new Set<string>()
      const impactedFrontend: any[] = []
      const impactedApi: any[] = []
      const impactedBackend: any[] = []

      const pushToPlane = (item: { id: string; kind: string }, forcePlane?: 0 | 1 | 2) => {
        if (item.id === matchedNode!.id) return
        const plane = forcePlane ?? classifyNodePlane(item.id, item.kind)
        const entry = { label: item.id, file: item.id, z: plane }
        if (plane === 0 && !seenZ0.has(item.id)) {
          seenZ0.add(item.id)
          impactedFrontend.push(entry)
        } else if (plane === 1 && !seenZ1.has(item.id)) {
          seenZ1.add(item.id)
          impactedApi.push(entry)
        } else if (plane === 2 && !seenZ2.has(item.id)) {
          seenZ2.add(item.id)
          impactedBackend.push(entry)
        }
      }

      for (const item of report.itemsByClass.contract) pushToPlane(item, 1)
      for (const item of report.itemsByClass.data) pushToPlane(item, 2)
      for (const [cls, items] of Object.entries(report.itemsByClass)) {
        if (cls === 'contract' || cls === 'data') continue
        for (const item of items) pushToPlane(item)
      }

      const directCount = Object.values(report.itemsByClass)
        .flat()
        .filter((item) => item.depth === 1).length

      const sanitize = (id: string) => id.replace(/[^a-zA-Z0-9_]/g, '_')
      const lines: string[] = [
        '```mermaid',
        'flowchart TD',
        `    %% Blast Radius for ${matchedNode.id}`,
        `    ${sanitize(matchedNode.id)}["💥 ROOT: ${matchedNode.id.replace(/"/g, "'")}"]:::rootClass`,
      ]

      const seenMermaidIds = new Set<string>([matchedNode.id])
      const allImpacted = [...impactedFrontend, ...impactedApi, ...impactedBackend]
      const topImpacted = allImpacted.slice(0, 15)
      for (const n of topImpacted) {
        if (seenMermaidIds.has(n.label)) continue
        seenMermaidIds.add(n.label)
        const layerTag = n.z === 0 ? 'Z=0 UI' : n.z === 1 ? 'Z=1 API' : 'Z=2 DB'
        lines.push(`    ${sanitize(n.label)}["[${layerTag}] ${n.label.replace(/"/g, "'")}"]`)
        lines.push(`    ${sanitize(matchedNode.id)} --> ${sanitize(n.label)}`)
      }

      lines.push('    classDef rootClass fill:#f43f5e,stroke:#fff,stroke-width:2px,color:#fff;')
      lines.push('```')

      const rootZ = classifyNodePlane(matchedNode.id, matchedNode.kind)
      return {
        rootNode: {
          id: matchedNode.id,
          label: matchedNode.id,
          file: (matchedNode as any).path || (matchedNode as any).file || matchedNode.id,
          z: rootZ,
        },
        impactedFrontend,
        impactedApi,
        impactedBackend,
        totalImpactCount: impactedFrontend.length + impactedApi.length + impactedBackend.length,
        directCount,
        contains:
          matchedNode.kind === 'file'
            ? store.getNodes<SymbolNode>('symbol').filter((s) => s.file === (matchedNode as FileNode).path).map((s) => s.name)
            : undefined,
        mermaid: lines.join('\n'),
        crossStackReport: report,
      }
    }
  }

  // Fallback to 3D DB nodes
  const nodes = db.getNodes3D()
  const edges = db.getEdges3D()

  // Find root matching node
  const root = findBestMatch(nodes, query, (n) => [n.id, n.label, n.file])

  if (!root) return null

  // Pre-index edges into O(1) adjacency lists for mega-graph scalability
  const outgoingMap = new Map<string, typeof edges>()
  const incomingMap = new Map<string, typeof edges>()

  for (const edge of edges) {
    let outList = outgoingMap.get(edge.from_id)
    if (!outList) {
      outList = []
      outgoingMap.set(edge.from_id, outList)
    }
    outList.push(edge)

    let inList = incomingMap.get(edge.to_id)
    if (!inList) {
      inList = []
      incomingMap.set(edge.to_id, inList)
    }
    inList.push(edge)
  }

  // Forward & Backward BFS traversal
  const visited = new Set<string>([root.id])
  const queue: string[] = [root.id]
  const traversedEdges: { source: string; target: string; relation: string }[] = []

  while (queue.length > 0) {
    const currId = queue.shift()!

    // Find outgoing edges (downstream impact) via O(1) adjacency lookup
    const outgoing = outgoingMap.get(currId) || []
    for (const edge of outgoing) {
      traversedEdges.push({ source: edge.from_id, target: edge.to_id, relation: edge.label || edge.kind })
      if (!visited.has(edge.to_id)) {
        visited.add(edge.to_id)
        queue.push(edge.to_id)
      }
    }

    // Find incoming edges (upstream impact) via O(1) adjacency lookup
    const incoming = incomingMap.get(currId) || []
    for (const edge of incoming) {
      traversedEdges.push({ source: edge.from_id, target: edge.to_id, relation: edge.label || edge.kind })
      if (!visited.has(edge.from_id)) {
        visited.add(edge.from_id)
        queue.push(edge.from_id)
      }
    }
  }

  const nodeMap = new Map<string, (typeof nodes)[0]>()
  for (const n of nodes) nodeMap.set(n.id, n)

  const impactedNodes: typeof nodes = []
  for (const id of visited) {
    if (id !== root.id) {
      const n = nodeMap.get(id)
      if (n) impactedNodes.push(n)
    }
  }

  const impactedFrontend = impactedNodes.filter((n) => n.layer === 'frontend')
  const impactedApi = impactedNodes.filter((n) => n.layer === 'api')
  const impactedBackend = impactedNodes.filter((n) => n.layer === 'backend')

  // Generate Mermaid diagram for blast radius
  const sanitize = (id: string) => id.replace(/[^a-zA-Z0-9_]/g, '_')
  const lines: string[] = [
    '```mermaid',
    'flowchart TD',
    `    %% Blast Radius for ${root.label}`,
    `    ${sanitize(root.id)}["💥 ROOT: ${root.label.replace(/"/g, "'")}"]:::rootClass`,
  ]

  for (const n of impactedNodes) {
    const layerTag = n.layer === 'frontend' ? 'Z=0 UI' : n.layer === 'api' ? 'Z=1 API' : 'Z=2 DB'
    lines.push(`    ${sanitize(n.id)}["[${layerTag}] ${n.label.replace(/"/g, "'")}"]`)
  }

  for (const e of traversedEdges) {
    lines.push(`    ${sanitize(e.source)} -->|${e.relation}| ${sanitize(e.target)}`)
  }

  lines.push('    classDef rootClass fill:#f43f5e,stroke:#fff,stroke-width:2px,color:#fff;')
  lines.push('```')

  return {
    rootNode: root,
    impactedFrontend,
    impactedApi,
    impactedBackend,
    totalImpactCount: impactedNodes.length,
    mermaid: lines.join('\n'),
  }
}

export async function cmdBlast(target: string): Promise<void> {
  const config: Config = loadConfig()
  const db = new DB(config.databasePath)

  console.log(`\n=== Esc Semantic Blast Radius Analysis: "${target}" ===`)
  const result = computeBlastRadius(target, db)

  if (!result) {
    console.log(`No symbol or node matching "${target}" found in 3D Knowledge Graph.`)
    console.log(`Run 'esc sync' first to ensure all symbols are indexed.`)
    db.close()
    return
  }

  const { rootNode, impactedFrontend, impactedApi, impactedBackend, totalImpactCount, directCount, contains, mermaid } = result

  console.log(`\n💥 Root Node: [Plane Z=${rootNode.z}] ${rootNode.label}`)
  console.log(`   Location: ${rootNode.file}${rootNode.line ? `:${rootNode.line}` : ''}`)
  if (contains?.length) console.log(`   Contains: ${contains.join(', ')}`)
  console.log(`   Total Blast Radius: ${totalImpactCount} dependent entities across 3 planes${directCount !== undefined ? ` (${directCount} directly)` : ''}\n`)

  if (impactedBackend.length > 0) {
    console.log(`⛁ Plane Z=2 (Backend & Database Impacts - ${impactedBackend.length}):`)
    for (const b of impactedBackend) {
      console.log(`   - ${b.label} (${b.file})`)
    }
  }

  if (impactedApi.length > 0) {
    console.log(`\n⚡ Plane Z=1 (Interface & API Route Impacts - ${impactedApi.length}):`)
    for (const a of impactedApi) {
      console.log(`   - ${a.label} (${a.file})`)
    }
  }

  if (impactedFrontend.length > 0) {
    console.log(`\n◈ Plane Z=0 (Frontend UI & Button Impacts - ${impactedFrontend.length}):`)
    for (const f of impactedFrontend) {
      console.log(`   - ${f.label} (${f.file})`)
    }
  }

  // Render 3D Cross-Plane Terminal Visualizer Diagram
  try {
    const terminalDiagram = renderCrossPlaneDiagram({
      rootSymbol: rootNode.label,
      rootFile: rootNode.file,
      z0Ui: impactedFrontend.map((f) => `${f.label} (${f.file})`),
      z1Api: impactedApi.map((a) => `${a.label} (${a.file})`),
      z2Data: impactedBackend.map((b) => `${b.label} (${b.file})`),
      totalEntities: totalImpactCount,
    })
    console.log(terminalDiagram)
  } catch {
    // Graceful fallback to raw text if terminal width or formatting fails
  }

  console.log('\n--- Cross-Plane Blast Radius Diagram (Mermaid) ---')
  console.log(mermaid)
  console.log('=======================================================\n')

  db.close()
}
