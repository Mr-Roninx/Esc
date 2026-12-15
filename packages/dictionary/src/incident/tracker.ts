
import * as path from 'path'
import * as crypto from 'crypto'
import { JsonlStore } from '../store/jsonl'
import { IncidentNode, ServiceNode, isServiceNode, isRouteNode } from '../model/node-types'

export interface DeclareIncidentParams {
  title: string
  severity?: 'critical' | 'high' | 'medium' | 'low'
  affectedServices?: string[]
  rootCauseCommit?: string
  description?: string
  mitigationSteps?: string[]
}

export interface IncidentCorrelationResult {
  incident: IncidentNode
  affectedServices: ServiceNode[]
  impactedRoutes: string[]
  rootCauseCommit?: string
  edgesCount: number
}

export class IncidentTracker {
  private store: JsonlStore
  private projectRoot: string

  constructor(store: JsonlStore, projectRoot: string = process.cwd()) {
    this.store = store
    this.projectRoot = path.resolve(projectRoot)
  }

  public declareIncident(params: DeclareIncidentParams): IncidentNode {
    const incId = `incident:inc-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`
    const now = new Date().toISOString()

    const node: IncidentNode = {
      id: incId,
      kind: 'incident',
      title: params.title,
      severity: params.severity ?? 'high',
      status: 'open',
      detectedAt: now,
      affectedServices: params.affectedServices ?? [],
      rootCauseCommit: params.rootCauseCommit,
      source: 'declared',
    }
    if (params.description) {
      ;(node as any).description = params.description
    }
    if (params.mitigationSteps) {
      ;(node as any).mitigationSteps = params.mitigationSteps
    }

    this.store.upsertNode(node)

    // Edge to affected services
    if (params.affectedServices) {
      for (const svcName of params.affectedServices) {
        const svcId = svcName.startsWith('service:') ? svcName : `service:${svcName}`
        this.store.upsertEdge({
          from: incId,
          to: svcId,
          kind: 'monitored_by',
          source: 'declared',
          resolved: true,
        })
      }
    }

    return node
  }

  public listIncidents(filterStatus?: 'open' | 'mitigated' | 'resolved'): IncidentNode[] {
    const incidents = this.store.getNodes('incident') as IncidentNode[]
    if (filterStatus) {
      return incidents.filter((i) => i.status === filterStatus)
    }
    return incidents
  }

  public getIncident(id: string): IncidentNode | null {
    const node = this.store.getNode(id)
    if (node && node.kind === 'incident') {
      return node as IncidentNode
    }
    return null
  }

  public mitigateIncident(id: string, note?: string): IncidentNode | null {
    const inc = this.getIncident(id)
    if (!inc) return null

    inc.status = 'mitigated'
    if (note) {
      ;(inc as any).mitigationNote = note
    }
    this.store.upsertNode(inc)
    return inc
  }

  public resolveIncident(id: string, resolutionSummary?: string): IncidentNode | null {
    const inc = this.getIncident(id)
    if (!inc) return null

    inc.status = 'resolved'
    if (resolutionSummary) {
      ;(inc as any).resolutionSummary = resolutionSummary
    }
    this.store.upsertNode(inc)
    return inc
  }

  public correlateIncident(incidentId: string): IncidentCorrelationResult | null {
    const inc = this.getIncident(incidentId)
    if (!inc) return null

    const affectedServices: ServiceNode[] = []
    const impactedRoutes: string[] = []
    const edges = this.store.getEdges()

    const incidentEdges = edges.filter((e) => e.from === incidentId || e.to === incidentId)

    for (const edge of incidentEdges) {
      const otherId = edge.from === incidentId ? edge.to : edge.from
      const otherNode = this.store.getNode(otherId)
      if (otherNode && isServiceNode(otherNode)) {
        affectedServices.push(otherNode)
      }
    }

    // Trace routes connected to affected services (both outgoing and incoming edges)
    for (const svc of affectedServices) {
      const svcEdges = edges.filter((e) => e.from === svc.id || e.to === svc.id)
      for (const se of svcEdges) {
        const otherId = se.from === svc.id ? se.to : se.from
        const target = this.store.getNode(otherId)
        if (target && isRouteNode(target) && !impactedRoutes.includes(target.id)) {
          impactedRoutes.push(target.id)
        }
      }
    }

    return {
      incident: inc,
      affectedServices,
      impactedRoutes,
      rootCauseCommit: inc.rootCauseCommit,
      edgesCount: incidentEdges.length,
    }
  }
}
