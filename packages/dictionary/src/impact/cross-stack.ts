import { JsonlStore } from '../store/jsonl'
import { Node } from '../model/node-types'
import { Edge } from '../model/edge-types'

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
}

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

    const visitedNodes = new Set<string>([targetId])
    const seenImpacted = new Set<string>()

    // Queue for BFS traversal: [nodeId, currentDepth]
    const queue: [string, number][] = [[targetId, 0]]
    const allNodes = this.store.getNodes()
    const nodeById = new Map<string, Node>(allNodes.map((n) => [n.id, n]))
    const allEdges = this.store.getEdges()
    const adjByNode = new Map<string, Edge[]>()
    for (const edge of allEdges) {
      const fromList = adjByNode.get(edge.from) ?? []
      fromList.push(edge)
      adjByNode.set(edge.from, fromList)

      const toList = adjByNode.get(edge.to) ?? []
      toList.push(edge)
      adjByNode.set(edge.to, toList)
    }

    while (queue.length > 0) {
      const [currId, depth] = queue.shift()!
      if (depth >= maxDepth) continue

      // Find all forward and reverse edges connected to currId
      for (const edge of adjByNode.get(currId) ?? []) {
        let neighborId: string | null = null
        let isForward = false

        if (edge.from === currId) {
          neighborId = edge.to
          isForward = true
        } else if (edge.to === currId) {
          neighborId = edge.from
          isForward = false
        }

        if (!neighborId || neighborId === targetId) continue

        const neighborNode = nodeById.get(neighborId)
        const kind = neighborNode?.kind ?? 'unknown'

        const impactClass = this.classifyImpact(edge, neighborNode, isForward)
        const riskLevel = this.calculateRisk(impactClass, depth)

        if (!seenImpacted.has(`${neighborId}:${impactClass}`)) {
          seenImpacted.add(`${neighborId}:${impactClass}`)

          const item: ImpactedItem = {
            id: neighborId,
            kind,
            impactClass,
            reason: this.generateReason(impactClass, edge, isForward, kind),
            edgeKind: edge.kind,
            provenance: edge.source === 'parsed' ? 'proven' : 'inferred',
            riskLevel,
            evidenceRef: (edge as any).evidence?.[0]?.file ?? (neighborNode as any)?.file,
          }

          if (!filterClass || filterClass === impactClass) {
            itemsByClass[impactClass].push(item)
          }
        }

        if (!visitedNodes.has(neighborId)) {
          visitedNodes.add(neighborId)
          queue.push([neighborId, depth + 1])
        }
      }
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
      if (matchesTarget && !recommendedTests.includes(testNode.id)) {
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

  private classifyImpact(edge: Edge, node?: Node, _isForward: boolean = true): ImpactClass {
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

    // 4. Data
    if (
      kind === 'table' ||
      kind === 'column' ||
      kind === 'migration' ||
      kind === 'datastore' ||
      edgeKind === 'queries' ||
      edgeKind === 'migrates' ||
      edgeKind === 'writes'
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

