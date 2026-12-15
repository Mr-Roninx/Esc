import { JsonlStore } from '../store/jsonl'
import { EvidenceItem } from '../model/evidence'
import { isEndpointNode, isRouteNode, isTableNode, isServiceNode } from '../model/node-types'


export type DriftKind =
  | 'DECLARED_NOT_DEPLOYED'
  | 'DEPLOYED_NOT_DECLARED'
  | 'OBSERVED_NOT_DECLARED'
  | 'OBSERVED_NOT_DEPLOYED'
  | 'SCHEMA_DRIFT'

export interface DriftViolation {
  id: string
  kind: DriftKind
  severity: 'high' | 'medium' | 'low'
  nodeId: string
  environment: string
  message: string
  declaredEvidence?: EvidenceItem
  deployedEvidence?: EvidenceItem
  observedEvidence?: EvidenceItem
  detectedAt: string
}

export interface DriftReport {
  timestamp: string
  environment: string
  totalDrifts: number
  drifts: DriftViolation[]
  summary: {
    declaredNotDeployed: number
    deployedNotDeclared: number
    observedNotDeclared: number
    observedNotDeployed: number
    schemaDrift: number
  }
}

export interface RealityCorrelation {
  nodeId: string
  layers: {
    declared: boolean
    deployed: boolean
    observed: boolean
  }
  evidence: {
    declared: EvidenceItem[]
    deployed: EvidenceItem[]
    observed: EvidenceItem[]
  }
  status: 'synchronized' | 'drift_detected' | 'unverified'
}

export class ArchitectureCorrelationService {
  private store: JsonlStore
  private customEvidenceMap: Map<string, EvidenceItem[]> = new Map()

  constructor(store: JsonlStore) {
    this.store = store
  }

  public ingestEvidence(targetId: string, evidence: EvidenceItem): void {
    const list = this.customEvidenceMap.get(targetId) ?? []
    list.push(evidence)
    this.customEvidenceMap.set(targetId, list)
  }

  public getAllEvidence(targetId: string): EvidenceItem[] {
    const list: EvidenceItem[] = [...(this.customEvidenceMap.get(targetId) ?? [])]

    // Also check node-level evidence if target is a node
    const node = this.store.getNode(targetId)
    if (node && (node as any).evidence && Array.isArray((node as any).evidence)) {
      list.push(...(node as any).evidence)
    }

    // Default static evidence for nodes parsed from disk
    if (
      !list.some((e) => (e.realityLayer ?? (e as any).layer) === 'declared') &&
      node &&
      node.source === 'parsed'
    ) {
      list.push({
        kind: 'static',
        file: (node as any).file ?? node.id,
        realityLayer: 'declared',
        confidence: 1.0,
        provenance: 'parsed',
      })
    }

    return list
  }

  public correlate(nodeId: string, environment: string = 'production'): RealityCorrelation {
    const allEvidence = this.getAllEvidence(nodeId)

    const declared = allEvidence.filter(
      (e) => (e.realityLayer ?? (e as any).layer ?? 'declared') === 'declared'
    )
    const deployed = allEvidence.filter(
      (e) =>
        (e.realityLayer ?? (e as any).layer) === 'deployed' &&
        (!e.environment || e.environment === environment)
    )
    const observed = allEvidence.filter(
      (e) =>
        (e.realityLayer ?? (e as any).layer) === 'observed' &&
        (!e.environment || e.environment === environment)
    )

    const hasDeclared = declared.length > 0
    const hasDeployed = deployed.length > 0
    const hasObserved = observed.length > 0

    let status: RealityCorrelation['status'] = 'unverified'
    if (hasDeclared && hasDeployed && hasObserved) {
      status = 'synchronized'
    } else if ((hasDeclared && !hasDeployed) || (!hasDeclared && (hasDeployed || hasObserved))) {
      status = 'drift_detected'
    }

    return {
      nodeId,
      layers: {
        declared: hasDeclared,
        deployed: hasDeployed,
        observed: hasObserved,
      },
      evidence: {
        declared,
        deployed,
        observed,
      },
      status,
    }
  }

  public detectDrift(options?: { environment?: string }): DriftReport {
    const env = options?.environment ?? 'production'
    const drifts: DriftViolation[] = []
    const now = new Date().toISOString()

    const nodes = this.store.getNodes()

    // 1. Check all stored nodes for declared vs deployed drift
    for (const node of nodes) {
      // Focus drift detection on architectural entities: endpoint, route, service, workload, table
      const isRelevant =
        isEndpointNode(node) ||
        isRouteNode(node) ||
        isServiceNode(node) ||
        isTableNode(node) ||
        node.kind === 'workload'

      if (!isRelevant) continue

      const correlation = this.correlate(node.id, env)

      // DECLARED_NOT_DEPLOYED: Code declares endpoint/service, but no deployment in target environment
      if (correlation.layers.declared && !correlation.layers.deployed) {
        // High severity if observed in prod without deployment, medium otherwise
        drifts.push({
          id: `drift:${env}:dnd:${node.id}`,
          kind: 'DECLARED_NOT_DEPLOYED',
          severity: 'medium',
          nodeId: node.id,
          environment: env,
          message: `Node '${node.id}' is declared in source code/contracts but has no verified deployment in '${env}'.`,
          declaredEvidence: correlation.evidence.declared[0],
          detectedAt: now,
        })
      }
    }

    // 2. Check for entities in customEvidenceMap that might be DEPLOYED_NOT_DECLARED or OBSERVED_NOT_DECLARED
    for (const [targetId, evidenceList] of this.customEvidenceMap.entries()) {
      const node = this.store.getNode(targetId)
      const envEvidence = evidenceList.filter((e) => !e.environment || e.environment === env)

      const hasDeclared =
        node != null ||
        envEvidence.some((e) => (e.realityLayer ?? (e as any).layer) === 'declared')
      const declaredItem = envEvidence.find(
        (e) => (e.realityLayer ?? (e as any).layer) === 'declared'
      )
      const deployedItem = envEvidence.find(
        (e) => (e.realityLayer ?? (e as any).layer) === 'deployed'
      )
      const observedItem = envEvidence.find(
        (e) => (e.realityLayer ?? (e as any).layer) === 'observed'
      )

      // DEPLOYED_NOT_DECLARED (Shadow deployment)
      if (deployedItem && !hasDeclared) {
        drifts.push({
          id: `drift:${env}:dep_nd:${targetId}`,
          kind: 'DEPLOYED_NOT_DECLARED',
          severity: 'high',
          nodeId: targetId,
          environment: env,
          message: `Resource '${targetId}' is actively deployed in '${env}' but has no matching source code declaration or contract.`,
          deployedEvidence: deployedItem,
          detectedAt: now,
        })
      }

      // OBSERVED_NOT_DECLARED (Shadow API / Traffic to undeclared resource)
      if (observedItem && !hasDeclared) {
        drifts.push({
          id: `drift:${env}:obs_nd:${targetId}`,
          kind: 'OBSERVED_NOT_DECLARED',
          severity: 'high',
          nodeId: targetId,
          environment: env,
          message: `Live traffic / telemetry was observed for '${targetId}' in '${env}', but it is not declared in source code.`,
          observedEvidence: observedItem,
          detectedAt: now,
        })
      }

      // OBSERVED_NOT_DEPLOYED (Traffic to undeployed / decommissioned resource)
      if (observedItem && hasDeclared && !deployedItem) {
        drifts.push({
          id: `drift:${env}:obs-undeployed:${targetId}`,
          kind: 'OBSERVED_NOT_DEPLOYED',
          severity: 'high',
          nodeId: targetId,
          environment: env,
          message: `Entity '${targetId}' has runtime traffic in '${env}' without corresponding deployment evidence.`,
          declaredEvidence: declaredItem,
          observedEvidence: observedItem,
          detectedAt: now,
        })
      }
    }

    // 3. Schema drift detection: Compare declared table columns vs observed/deployed table columns
    for (const node of nodes) {
      if (isTableNode(node)) {
        const declaredCols = new Set(node.columns ?? [])
        const evidenceList = this.getAllEvidence(node.id)
        for (const ev of evidenceList) {
          const evLayer = ev.realityLayer ?? (ev as any).layer
          if (evLayer === 'deployed' || evLayer === 'observed') {
            const liveCols = (ev as any).metadata?.columns as string[] | undefined
            if (liveCols && Array.isArray(liveCols)) {
              const missingInCode = liveCols.filter((c) => !declaredCols.has(c))
              const missingInDb = Array.from(declaredCols).filter((c) => !liveCols.includes(c))
              if (missingInCode.length > 0 || missingInDb.length > 0) {
                drifts.push({
                  id: `drift:${env}:schema:${node.id}`,
                  kind: 'SCHEMA_DRIFT',
                  severity: 'high',
                  nodeId: node.id,
                  environment: env,
                  message: `Schema drift in table '${node.name}': Live columns [${missingInCode.join(', ')}] missing in code, declared columns [${missingInDb.join(', ')}] missing in '${env}'.`,
                  declaredEvidence: evidenceList.find(
                    (e) => (e.realityLayer ?? (e as any).layer ?? 'declared') === 'declared'
                  ),
                  deployedEvidence: evLayer === 'deployed' ? ev : undefined,
                  observedEvidence: evLayer === 'observed' ? ev : undefined,
                  detectedAt: now,
                })
              }
            }
          }
        }
      }
    }

    const summary = {
      declaredNotDeployed: drifts.filter((d) => d.kind === 'DECLARED_NOT_DEPLOYED').length,
      deployedNotDeclared: drifts.filter((d) => d.kind === 'DEPLOYED_NOT_DECLARED').length,
      observedNotDeclared: drifts.filter((d) => d.kind === 'OBSERVED_NOT_DECLARED').length,
      observedNotDeployed: drifts.filter((d) => d.kind === 'OBSERVED_NOT_DEPLOYED').length,
      schemaDrift: drifts.filter((d) => d.kind === 'SCHEMA_DRIFT').length,
    }

    return {
      timestamp: now,
      environment: env,
      totalDrifts: drifts.length,
      drifts,
      summary,
    }
  }
}
