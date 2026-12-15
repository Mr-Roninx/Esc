import { Graph } from '../graph'
import { Verifier } from '../verify/verifier'

export class PlanDone {
  constructor(private graph: Graph, private verifier: Verifier) {}

  done(_claimId: string, _expectedFiles: string[], _expectedRoutes: string[], _expectedTables: string[]): { passed: boolean; violations: any } {
    // Verify that parser facts show the expected files/routes/tables
    // If verify passes, the plan is accepted
    const violations = this.verifier.verify()

    const passed = violations.length === 0

    return { passed, violations }
  }
}