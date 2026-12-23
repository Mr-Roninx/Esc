import { PlanEvents, Source } from './events'
import { Graph } from '../graph'
import { currentBranch } from '../core/git'
import { Verifier } from '../verify/verifier'
import { generateUuid } from './uuid-utils'

export class PlanNext {
  constructor(private graph: Graph, private verifier: Verifier, private projectRoot: string = process.cwd()) {}

  next(task: string, files?: string[]): { claimId: string; event: any; relatedNodes: string[] } {
    const kws = task
      .toLowerCase()
      .split(/\s+/)
      .filter((w) => w.length > 2)
    const relatedNodes = this.graph
      .getAllNodes()
      .filter(
        (n) =>
          (files && files.some((f) => n.filePath === f)) ||
          kws.some((k) => n.label.toLowerCase().includes(k) || n.filePath.toLowerCase().includes(k))
      )
      .map((n) => n.id)
      .slice(0, 20)

    const claimId = generateUuid().substring(0, 8)
    const event = PlanEvents.propose(claimId, currentBranch(this.projectRoot) ?? 'unknown', relatedNodes.join(','), Source.Agent)

    return { claimId, event, relatedNodes }
  }
}

export class PlanDone {
  constructor(private graph: Graph, private verifier: Verifier) {}

  done(_claimId: string, expectedFiles: string[], expectedRoutes: string[], expectedTables: string[]): { passed: boolean; violations: any } {
    const violations = [...this.verifier.verify()]
    const nodeLabels = new Set(this.graph.getAllNodes().map((n) => n.label))
    const nodeFiles = new Set(this.graph.getAllNodes().map((n) => n.filePath))

    for (const f of expectedFiles) {
      if (!nodeFiles.has(f)) {
        violations.push({ type: 'missing-expected-file', message: `Expected file ${f} not indexed`, evidence: f, severity: 'warn' })
      }
    }
    for (const r of expectedRoutes) {
      if (!nodeLabels.has(r)) {
        violations.push({ type: 'missing-expected-route', message: `Expected route ${r} not indexed`, evidence: r, severity: 'warn' })
      }
    }
    for (const t of expectedTables) {
      if (!nodeLabels.has(t)) {
        violations.push({ type: 'missing-expected-table', message: `Expected table ${t} not indexed`, evidence: t, severity: 'warn' })
      }
    }

    const passed = violations.length === 0
    return { passed, violations }
  }
}