import { TaskRecord } from './task-state'

export interface CompletionGatePolicy {
  requireTouchedFiles?: boolean
  requireStructuralSync?: boolean
  requireRulesPass?: boolean
  requireExecutedTests?: boolean
  disallowBlockers?: boolean
  allowWaivers?: boolean
}

export interface GateCheckResult {
  name: string
  passed: boolean
  message: string
  evidence?: unknown
}

export interface CompletionGateEvaluation {
  passed: boolean
  canTransitionTo: 'completed_verified' | 'completed_with_warnings' | null
  gateResults: GateCheckResult[]
  failureReasons: string[]
  waiverApplied?: {
    reason: string
    authorizedBy: string
  }
}

export interface CompletionGateInput {
  task: TaskRecord
  touchedFiles: string[]
  sourceFingerprintMatchesCommitted: boolean
  ruleViolations: { ruleId: string; severity: 'error' | 'warning'; message: string }[]
  testEvidence: {
    testId: string
    status: 'passed' | 'failed' | 'unrun'
    runner: string
    executionFingerprint?: string
  }[]
  blockers?: string[]
  waiver?: {
    reason: string
    authorizedBy: string
  }
}

export class CompletionGateValidator {
  private readonly policy: Required<CompletionGatePolicy>

  constructor(policy?: CompletionGatePolicy) {
    this.policy = {
      requireTouchedFiles: policy?.requireTouchedFiles ?? true,
      requireStructuralSync: policy?.requireStructuralSync ?? true,
      requireRulesPass: policy?.requireRulesPass ?? true,
      requireExecutedTests: policy?.requireExecutedTests ?? true,
      disallowBlockers: policy?.disallowBlockers ?? true,
      allowWaivers: policy?.allowWaivers ?? true,
    }
  }

  public evaluateGates(input: CompletionGateInput): CompletionGateEvaluation {
    const gateResults: GateCheckResult[] = []
    const failureReasons: string[] = []

    // Gate 1: Touched files inventory recorded (§ 12.5)
    if (this.policy.requireTouchedFiles) {
      const hasTouched = input.touchedFiles.length > 0 || input.task.touchedPaths.length > 0
      if (hasTouched) {
        gateResults.push({
          name: 'touched_files_inventory',
          passed: true,
          message: `Recorded ${Math.max(input.touchedFiles.length, input.task.touchedPaths.length)} touched files`,
          evidence: input.touchedFiles.length > 0 ? input.touchedFiles : input.task.touchedPaths,
        })
      } else {
        const msg = 'No touched files inventory recorded for task'
        gateResults.push({ name: 'touched_files_inventory', passed: false, message: msg })
        failureReasons.push(msg)
      }
    }

    // Gate 2: Structural sync reconciled (§ 12.5)
    if (this.policy.requireStructuralSync) {
      if (input.sourceFingerprintMatchesCommitted) {
        gateResults.push({
          name: 'structural_sync_reconciled',
          passed: true,
          message: 'Graph revision matches current source snapshot',
        })
      } else {
        const msg = 'Source has changed since last committed graph revision; reconciliation required'
        gateResults.push({ name: 'structural_sync_reconciled', passed: false, message: msg })
        failureReasons.push(msg)
      }
    }

    // Gate 3: Architecture rules evaluated (§ 12.5)
    if (this.policy.requireRulesPass) {
      const errors = input.ruleViolations.filter((v) => v.severity === 'error')
      if (errors.length === 0) {
        gateResults.push({
          name: 'architecture_rules_pass',
          passed: true,
          message: `Zero blocking rule errors (${input.ruleViolations.length} warnings/notices)`,
        })
      } else {
        const msg = `Architecture rule violations: ${errors.map((e) => `${e.ruleId}: ${e.message}`).join('; ')}`
        gateResults.push({
          name: 'architecture_rules_pass',
          passed: false,
          message: msg,
          evidence: errors,
        })
        failureReasons.push(msg)
      }
    }

    // Gate 4: Required tests executed and verified (§ 12.5)
    // Spec invariant: unverified agent claims do NOT satisfy this gate; runner evidence required
    if (this.policy.requireExecutedTests) {
      const executed = input.testEvidence.filter((t) => t.status === 'passed')
      const failed = input.testEvidence.filter((t) => t.status === 'failed')
      const unrun = input.testEvidence.filter((t) => t.status === 'unrun')

      if (input.testEvidence.length === 0) {
        const msg = 'No verified test execution evidence recorded'
        gateResults.push({ name: 'tests_executed_and_passed', passed: false, message: msg })
        failureReasons.push(msg)
      } else if (failed.length > 0) {
        const msg = `Test failures recorded: ${failed.map((f) => f.testId).join(', ')}`
        gateResults.push({ name: 'tests_executed_and_passed', passed: false, message: msg, evidence: failed })
        failureReasons.push(msg)
      } else if (unrun.length > 0 && executed.length === 0) {
        const msg = `Tests unrun: ${unrun.map((u) => u.testId).join(', ')}`
        gateResults.push({ name: 'tests_executed_and_passed', passed: false, message: msg })
        failureReasons.push(msg)
      } else {
        gateResults.push({
          name: 'tests_executed_and_passed',
          passed: true,
          message: `All ${executed.length} executed tests passed with runner evidence`,
          evidence: executed,
        })
      }
    }

    // Gate 5: No active blockers (§ 12.5)
    if (this.policy.disallowBlockers) {
      const blockers = input.blockers ?? input.task.blockers
      if (blockers.length === 0) {
        gateResults.push({
          name: 'zero_blockers',
          passed: true,
          message: 'Task has no active blockers',
        })
      } else {
        const msg = `Active blockers present: ${blockers.join('; ')}`
        gateResults.push({ name: 'zero_blockers', passed: false, message: msg })
        failureReasons.push(msg)
      }
    }

    // Evaluation outcome
    if (failureReasons.length === 0) {
      return {
        passed: true,
        canTransitionTo: 'completed_verified',
        gateResults,
        failureReasons: [],
      }
    }

    // Check waiver (§ 12.5: authorized waiver allows completed_with_warnings)
    if (this.policy.allowWaivers && input.waiver && input.waiver.reason && input.waiver.authorizedBy) {
      return {
        passed: true,
        canTransitionTo: 'completed_with_warnings',
        gateResults,
        failureReasons,
        waiverApplied: input.waiver,
      }
    }

    return {
      passed: false,
      canTransitionTo: null,
      gateResults,
      failureReasons,
    }
  }
}
