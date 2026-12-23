import { JsonlStore } from '../store/jsonl'
import { Node, SymbolNode, isRouteNode, isSymbolNode } from '../model/node-types'
import { Edge, EdgeKind } from '../model/edge-types'
import { isUsageEdge } from '../link/usage-linker'
import { USAGE_FILE } from '../link/usages'

export type ImpactClass =
  | 'direct_code'
  | 'contract'
  | 'data'
  | 'infrastructure'
  | 'operational'
  | 'verification'

export interface ImpactedItem {
  id: string
  kind: string
  impactClass: ImpactClass
  reason: string
  edgeKind: string
  provenance: 'proven' | 'inferred'
  riskLevel: 'critical' | 'high' | 'medium' | 'low'
  evidenceRef?: string
  /** 1 when it uses the target itself, 2 when it uses something that does, and so on. */
  depth: number
}

/** Links whose two ends affect each other: a table and the code that defines or fills it. */
const MUTUAL = new Set<EdgeKind>(['writes', 'migrates', 'part_of', 'publishes', 'publishes_to'])
/** Links that describe code instead of depending on it. */
const DESCRIPTIVE = new Set<EdgeKind>(['realizes'])
/** Found next to code, whichever way the link points. Nothing is affected through them. */
const OUTER_CLASSES = new Set<ImpactClass>(['verification', 'operational', 'infrastructure'])

const fileOf = (id: string): string => id.replace(/^\w+:/, '').split('#')[0]

export interface CrossStackImpactReport {
  targetId: string
  totalImpacted: number
  summary: Record<ImpactClass, number>
  itemsByClass: Record<ImpactClass, ImpactedItem[]>
  recommendedTests: string[]
  risks: string[]
}

export class CrossStackImpactAnalyzer {
  private store: JsonlStore

  constructor(store: JsonlStore) {
    this.store = store
  }

  public analyze(targetId: string, options?: { maxDepth?: number; filterClass?: ImpactClass }): CrossStackImpactReport {
    const maxDepth = options?.maxDepth ?? 3
    const filterClass = options?.filterClass

    const itemsByClass: Record<ImpactClass, ImpactedItem[]> = {
      direct_code: [],
      contract: [],
      data: [],
      infrastructure: [],
      operational: [],
      verification: [],
    }

    const nodeById = new Map<string, Node>(this.store.getNodes().map((n) => [n.id, n]))
    const incoming = new Map<string, Edge[]>()
    const outgoing = new Map<string, Edge[]>()
    const index = (map: Map<string, Edge[]>, id: string, edge: Edge) => {
      const list = map.get(id)
      if (list) list.push(edge)
      else map.set(id, [edge])
    }
    let hasUsageLinks = false
    for (const edge of this.store.getEdges()) {
      if (DESCRIPTIVE.has(edge.kind)) continue
      index(incoming, edge.to, edge)
      index(outgoing, edge.from, edge)
      hasUsageLinks ||= isUsageEdge(edge)
    }
    const symbolsByFile = new Map<string, SymbolNode[]>()
    for (const node of nodeById.values()) {
      if (!isSymbolNode(node)) continue
      const list = symbolsByFile.get(node.file)
      if (list) list.push(node)
      else symbolsByFile.set(node.file, [node])
    }
    /** True for files whose functions are linked one by one, so the file as a whole says less. */
    const linkedByFunction = (file: string) => hasUsageLinks && USAGE_FILE.test(file)

    const visited = new Set<string>([targetId])
    const queue: Array<{ id: string; depth: number }> = [{ id: targetId, depth: 0 }]
    /** Continues from something without reporting it. */
    const alsoFrom = (id: string, depth: number) => {
      if (visited.has(id)) return
      visited.add(id)
      queue.push({ id, depth })
    }
    const found = new Map<string, ImpactedItem>()

    const reach = (id: string, edge: Edge, isForward: boolean, depth: number) => {
      if (id === targetId || found.has(id)) return
      const node = nodeById.get(id)
      const kind = node?.kind ?? 'unknown'
      const impactClass = this.classifyImpact(edge, node)
      found.set(id, {
        id,
        kind,
        impactClass,
        reason: this.generateReason(impactClass, edge, isForward, kind),
        edgeKind: edge.kind,
        provenance: edge.source === 'parsed' || isUsageEdge(edge) ? 'proven' : 'inferred',
        riskLevel: this.calculateRisk(impactClass, depth),
        evidenceRef: edge.evidence?.[0]?.file ?? (node as { file?: string } | undefined)?.file,
        depth,
      })
      if (visited.has(id)) return
      visited.add(id)
      if (OUTER_CLASSES.has(impactClass)) return
      if (id.startsWith('file:') && linkedByFunction(fileOf(id))) {
        // Loose code or an import affects nobody else. Anything else could be used by any function here
        if (!isUsageEdge(edge) && edge.kind !== 'imports') {
          for (const symbol of symbolsByFile.get(fileOf(id)) ?? []) alsoFrom(symbol.id, depth)
        }
        return
      }
      queue.push({ id, depth })
    }

    for (let next = queue.shift(); next; next = queue.shift()) {
      const { id, depth } = next
      const node = nodeById.get(id)

      if (depth === 0) {
        const file = node?.kind === 'file' ? fileOf(id) : null
        if (file) for (const symbol of symbolsByFile.get(file) ?? []) alsoFrom(symbol.id, 0)
        // Changing a class changes its methods
        if (node && isSymbolNode(node) && node.symbolKind === 'class') {
          for (const symbol of symbolsByFile.get(node.file) ?? []) {
            const inside = symbol.startLine >= node.startLine && symbol.endLine <= node.endLine
            if (symbol.symbolKind === 'method' && inside) alsoFrom(symbol.id, 0)
          }
        }
      }
      // The same thing can be known as a function and as a component
      const twin = id.startsWith('symbol:') ? id.replace('symbol:', 'component:') : id.replace(/^component:/, 'symbol:')
      if (twin !== id && nodeById.has(twin)) alsoFrom(twin, depth)

      if (depth >= maxDepth) continue

      for (const edge of incoming.get(id) ?? []) {
        // Older file-wide guesses by name; the links between functions replace them
        const guessed = edge.kind === 'calls' && !isUsageEdge(edge) && edge.from.startsWith('file:')
        if (guessed && linkedByFunction(fileOf(edge.from))) continue
        // A route does not affect the file it is written in
        if (edge.kind !== 'exposes') reach(edge.from, edge, false, depth + 1)
      }
      for (const edge of outgoing.get(id) ?? []) {
        const outer = OUTER_CLASSES.has(this.classifyImpact(edge, nodeById.get(edge.to)))
        if (edge.kind === 'exposes' || MUTUAL.has(edge.kind) || outer) reach(edge.to, edge, true, depth + 1)
      }
      if (node && isSymbolNode(node)) {
        // Routes are linked to their file. Pick the ones this function handles, when that is known
        const names = new Set(symbolsByFile.get(node.file)?.map((symbol) => symbol.name))
        for (const edge of outgoing.get(`file:${node.file}`) ?? []) {
          const route = nodeById.get(edge.to)
          if (edge.kind !== 'exposes' || !route || !isRouteNode(route)) continue
          if (route.handler === node.name || !names.has(route.handler)) reach(edge.to, edge, true, depth + 1)
        }
      }
    }

    // A file adds nothing when the functions in it are listed, nor a component next to its function
    const listedFiles = new Set([...found.keys()].filter((id) => id.startsWith('symbol:')).map(fileOf))
    for (const item of found.values()) {
      if (item.id.startsWith('file:') && item.impactClass === 'direct_code' && listedFiles.has(fileOf(item.id))) continue
      if (item.id.startsWith('component:') && found.has(item.id.replace('component:', 'symbol:'))) continue
      if (!filterClass || filterClass === item.impactClass) itemsByClass[item.impactClass].push(item)
    }

    // Extract recommended tests from verification class + direct test references
    const recommendedTests = itemsByClass.verification.map((t) => t.id)
    const cleanTarget = targetId.replace(/^(file:|symbol:|route:)/, '')
    for (const testNode of this.store.getNodes('test')) {
      const tAny = testNode as any
      const matchesTarget =
        (Array.isArray(tAny.targetSymbols) &&
          tAny.targetSymbols.some((s: string) => s === cleanTarget || cleanTarget.includes(s))) ||
        (Array.isArray(tAny.targetRoutes) &&
          tAny.targetRoutes.some((r: string) => cleanTarget.includes(r))) ||
        (typeof tAny.file === 'string' && tAny.file.includes(cleanTarget))
      const usesTarget =
        typeof tAny.file === 'string' && [...found.keys()].some((id) => /^(file|symbol):/.test(id) && fileOf(id) === tAny.file)
      if ((matchesTarget || usesTarget) && !recommendedTests.includes(testNode.id)) {
        recommendedTests.push(testNode.id)
      }
    }

    // Synthesize cross-stack risks
    const risks: string[] = []
    if (itemsByClass.contract.length > 0) {
      risks.push(
        `Contract risk: ${itemsByClass.contract.length} external/API contracts or schemas exposed to consumers are impacted.`
      )
    }
    if (itemsByClass.data.length > 0) {
      risks.push(
        `Data migration risk: ${itemsByClass.data.length} database tables/columns or migration files impacted. Backward compatibility required.`
      )
    }
    if (itemsByClass.infrastructure.length > 0) {
      risks.push(
        `Infrastructure risk: ${itemsByClass.infrastructure.length} workloads, pipelines, or cloud configs affected.`
      )
    }
    if (itemsByClass.operational.length > 0) {
      risks.push(
        `Operational risk: Active SLOs, alerts, or telemetry paths touch this entity.`
      )
    }

    const totalImpacted =
      itemsByClass.direct_code.length +
      itemsByClass.contract.length +
      itemsByClass.data.length +
      itemsByClass.infrastructure.length +
      itemsByClass.operational.length +
      itemsByClass.verification.length

    const summary: Record<ImpactClass, number> = {
      direct_code: itemsByClass.direct_code.length,
      contract: itemsByClass.contract.length,
      data: itemsByClass.data.length,
      infrastructure: itemsByClass.infrastructure.length,
      operational: itemsByClass.operational.length,
      verification: itemsByClass.verification.length,
    }

    return {
      targetId,
      totalImpacted,
      summary,
      itemsByClass,
      recommendedTests,
      risks,
    }
  }

  private classifyImpact(edge: Edge, node?: Node): ImpactClass {
    const kind = (node?.kind ?? '') as string
    const edgeKind = edge.kind as string

    // 1. Verification
    if (
      kind === 'test' ||
      edgeKind === 'tests' ||
      edgeKind === 'tested_by' ||
      edgeKind === 'validates' ||
      edgeKind === 'covers'
    ) {
      return 'verification'
    }

    // 2. Operational
    if (
      kind === 'incident' ||
      kind === 'slo' ||
      kind === 'observation' ||
      edgeKind === 'monitored_by'
    ) {
      return 'operational'
    }

    // 3. Infrastructure & Delivery
    if (
      kind === 'workload' ||
      kind === 'container_image' ||
      kind === 'pipeline' ||
      kind === 'deployment' ||
      edgeKind === 'proxies_to' ||
      edgeKind === 'connects_to' ||
      edgeKind === 'deployed_as' ||
      edgeKind === 'runs_on' ||
      edgeKind === 'built_by' ||
      edgeKind === 'configured_by'
    ) {
      return 'infrastructure'
    }

    // 4. Data. Code that queries a table is still code, so the link only decides for unknown items
    if (
      kind === 'table' ||
      kind === 'column' ||
      kind === 'migration' ||
      kind === 'datastore' ||
      (!node && (edgeKind === 'queries' || edgeKind === 'migrates' || edgeKind === 'writes'))
    ) {
      return 'data'
    }

    // 5. Contract
    if (
      kind === 'api' ||
      kind === 'endpoint' ||
      kind === 'route' ||
      kind === 'request_schema' ||
      kind === 'response_schema' ||
      kind === 'schema' ||
      edgeKind === 'exposes'
    ) {
      return 'contract'
    }

    // 6. Direct Code (default fallback for code symbols, files, components, hooks, imports, calls)
    return 'direct_code'
  }

  private calculateRisk(impactClass: ImpactClass, depth: number): 'critical' | 'high' | 'medium' | 'low' {
    if (depth === 1) {
      if (impactClass === 'data' || impactClass === 'contract') return 'critical'
      if (impactClass === 'infrastructure') return 'high'
      return 'medium'
    }
    if (depth === 2) {
      if (impactClass === 'contract' || impactClass === 'data') return 'high'
      return 'medium'
    }
    return 'low'
  }

  private generateReason(
    impactClass: ImpactClass,
    edge: Edge,
    isForward: boolean,
    neighborKind: string
  ): string {
    const direction = isForward ? 'downstream' : 'upstream'
    switch (impactClass) {
      case 'direct_code':
        return `${direction === 'upstream' ? 'Consumer/Caller' : 'Dependency'} via ${edge.kind} edge`
      case 'contract':
        return `API/Contract boundary affected (${neighborKind}) via ${edge.kind}`
      case 'data':
        return `Data persistence schema impacted (${neighborKind}) via ${edge.kind}`
      case 'infrastructure':
        return `Hosting/Deployment workload or config (${neighborKind}) via ${edge.kind}`
      case 'operational':
        return `Runtime telemetry/SLO path (${neighborKind}) linked via ${edge.kind}`
      case 'verification':
        return `Test suite validating this entity via ${edge.kind}`
    }
  }
}

export { CrossStackImpactAnalyzer as CrossStackImpactEngine }

