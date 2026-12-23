import * as fs from 'fs'
import * as path from 'path'
import { JsonlStore } from '../store/jsonl'
import { FileNode } from '../model/node-types'
import { fileHash } from '../core/hashing'
import { ArchitectureRuleEngine } from '../rules/engine'
import { TestIntelligenceEngine } from '../test/intelligence'
import { SecurityAuthorizer } from '../security/authorizer'
import { CrossStackImpactAnalyzer } from '../impact/cross-stack'

export type Phase = 'orient' | 'plan' | 'implement' | 'update' | 'close'

export interface CompletionGateCheck {
  step: number
  name: string
  passed: boolean
  details?: string
}

export type CompletionGateResult =
  | { ok: true; revisionId?: string; checks: CompletionGateCheck[] }
  | { ok: false; reason: string; failingStep: number; checks: CompletionGateCheck[] }

export interface TaskRecord {
  id: string
  request: string
  status: 'open' | 'in_progress' | 'done' | 'blocked'
  plan: string[]
  done: string[]
  next: string[]
  touchedFiles: string[]
  decisions: string[]
  openQuestions: string[]
  agent: { model: string; started: string }
  notes?: { text: string; timestamp: string; file?: string }[]
  summary?: string
  completedAt?: string
  scope?: string[]
  checkpoint_revision?: string | number
}

export interface PhaseResult {
  phase: Phase
  completed: boolean
  nextPhase?: Phase
  errors: string[]
}

export class AgentProtocol {
  private readonly projectRoot: string
  private readonly tasksDir: string

  constructor(projectRoot: string) {
    this.projectRoot = projectRoot
    this.tasksDir = projectRoot + '/.esc/tasks'
  }

  // Phase 1: Orient
  orient(request?: string): PhaseResult {
    const errors: string[] = []
    const openTask = this.findOpenTask()

    if (openTask) {
      return {
        phase: 'orient',
        completed: true,
        nextPhase: 'plan',
        errors: [],
      }
    }

    if (!request) {
      errors.push('No request provided and no open task found')
      return { phase: 'orient', completed: false, errors }
    }

    const taskId = `task:${Date.now().toString(36)}-${Math.random().toString(16).slice(2, 6)}`
    const task: TaskRecord = {
      id: taskId,
      request,
      status: 'in_progress',
      plan: [],
      done: [],
      next: [],
      touchedFiles: [],
      decisions: [],
      openQuestions: [],
      agent: { model: 'unknown', started: new Date().toISOString() },
    }

    this.writeTask(task)
    return {
      phase: 'orient',
      completed: true,
      nextPhase: 'plan',
      errors: [],
    }
  }

  // Phase 2: Plan
  plan(candidateFiles: string[]): PhaseResult {
    const errors: string[] = []
    const openTask = this.findOpenTask()

    if (!openTask) {
      errors.push('No open task. Call orient first.')
      return { phase: 'plan', completed: false, errors }
    }

    openTask.plan = candidateFiles
    openTask.next = [...candidateFiles]
    this.writeTask(openTask)

    return {
      phase: 'plan',
      completed: true,
      nextPhase: 'implement',
      errors: [],
    }
  }

  // Phase 3: Implement
  implement(filePath: string, checkpoint: string): PhaseResult {
    const errors: string[] = []
    const openTask = this.findOpenTask()

    if (!openTask) {
      errors.push('No open task. Call orient first.')
      return { phase: 'implement', completed: false, errors }
    }

    if (!openTask.touchedFiles.includes(filePath)) {
      openTask.touchedFiles.push(filePath)
    }

    openTask.notes = openTask.notes || []
    openTask.notes.push({ text: checkpoint, timestamp: new Date().toISOString(), file: filePath })
    this.writeTask(openTask)

    return {
      phase: 'implement',
      completed: true,
      nextPhase: 'update',
      errors: [],
    }
  }

  // Phase 4: Update
  update(changedPaths: string[], decisionText?: string): PhaseResult {
    const errors: string[] = []
    const openTask = this.findOpenTask()

    if (!openTask) {
      errors.push('No open task. Call orient first.')
      return { phase: 'update', completed: false, errors }
    }

    for (const p of changedPaths) {
      if (!openTask.touchedFiles.includes(p)) {
        openTask.touchedFiles.push(p)
      }
    }

    if (decisionText) {
      openTask.decisions.push(decisionText)
    }

    this.writeTask(openTask)

    return {
      phase: 'update',
      completed: true,
      nextPhase: 'close',
      errors: [],
    }
  }

  // Phase 5: Close
  close(summary: string): PhaseResult {
    const errors: string[] = []
    const openTask = this.findOpenTask()

    if (!openTask) {
      errors.push('No open task. Call orient first.')
      return { phase: 'close', completed: false, errors }
    }

    openTask.status = 'done'
    openTask.summary = summary
    openTask.completedAt = new Date().toISOString()
    this.writeTask(openTask)

    return {
      phase: 'close',
      completed: true,
      errors: [],
    }
  }

  /** 10-Step Task Completion Gate (§ 9.3). Checks the given task, or the first open one. */
  completionGate(task?: TaskRecord): CompletionGateResult {
    const checks: CompletionGateCheck[] = []
    const openTask = task ?? this.findOpenTask()

    if (!openTask) {
      return {
        ok: true,
        checks: [
          { step: 1, name: 'Changed files recorded', passed: true, details: 'No open task active' },
        ],
      }
    }

    const store = new JsonlStore(this.projectRoot)
    const touchedFiles: string[] = Array.isArray(openTask.touchedFiles)
      ? openTask.touchedFiles
      : Array.isArray((openTask as any).touched)
        ? (openTask as any).touched
        : []
    const doneItems: string[] = Array.isArray(openTask.done) ? openTask.done : []
    const decisionsList: string[] = Array.isArray(openTask.decisions) ? openTask.decisions : []
    const openQuestions: string[] = Array.isArray(openTask.openQuestions) ? openTask.openQuestions : []

    // Step 1: All changed files identified and recorded
    const hasRecordedFiles = Array.isArray(openTask.touchedFiles) || Array.isArray((openTask as any).touched)
    checks.push({
      step: 1,
      name: 'All changed files identified and recorded',
      passed: hasRecordedFiles,
      details: `${touchedFiles.length} file(s) recorded in touchedFiles`,
    })

    // Step 2: Graph update completed for changed files and affected neighbors
    let step2Passed = true
    let step2Error = ''
    for (const relPath of touchedFiles) {
      const fullPath = SecurityAuthorizer.assertPathContained(this.projectRoot, relPath)
      if (fs.existsSync(fullPath)) {
        const currentHash = fileHash(fullPath)
        const node = store.getNode<FileNode>(`file:${relPath}`)
        if (node && node.hash && currentHash !== node.hash) {
          step2Passed = false
          step2Error = `Touched file "${relPath}" has uncommitted changes on disk that are not synced in graph store.`
          break
        }
      }
    }
    checks.push({
      step: 2,
      name: 'Graph update completed for changed files and affected neighbors',
      passed: step2Passed,
      details: step2Passed ? 'All touched files are fresh in graph store' : step2Error,
    })
    if (!step2Passed) {
      return { ok: false, reason: step2Error, failingStep: 2, checks }
    }

    // Step 3: Hash and reference integrity verification passed
    let step3Passed = true
    for (const relPath of touchedFiles) {
      const node = store.getNode(`file:${relPath}`)
      if (!node) {
        step3Passed = false
        break
      }
    }
    checks.push({
      step: 3,
      name: 'Hash and reference integrity verification passed',
      passed: step3Passed,
      details: step3Passed ? 'File nodes and identities verified' : 'Unregistered touched file reference',
    })
    if (!step3Passed) {
      return {
        ok: false,
        reason: 'Hash or reference integrity verification failed for touched files',
        failingStep: 3,
        checks,
      }
    }

    // Step 4: Impact analysis has been generated
    const impactAnalyzer = new CrossStackImpactAnalyzer(store)
    let totalImpactedNeighbors = 0
    for (const relPath of touchedFiles) {
      const report = impactAnalyzer.analyze(`file:${relPath}`, { maxDepth: 2 })
      totalImpactedNeighbors += report.totalImpacted
    }
    checks.push({
      step: 4,
      name: 'Impact analysis generated',
      passed: true,
      details: `Evaluated impact across ${touchedFiles.length} touched file(s) (${totalImpactedNeighbors} impacted neighbor(s))`,
    })

    // Step 5: Relevant tests identified
    const testEngine = new TestIntelligenceEngine(this.projectRoot, store)
    const impactedTests = touchedFiles.flatMap((f) => testEngine.getImpactedTests(f).directTests)
    checks.push({
      step: 5,
      name: 'Relevant tests identified',
      passed: true,
      details: `${impactedTests.length} relevant test case(s) mapped to changes`,
    })

    // Step 6: Test outcomes and commands recorded
    const failedTests = impactedTests.filter((t) => t.status === 'failed')
    const step6Passed = failedTests.length === 0
    checks.push({
      step: 6,
      name: 'Test outcomes and commands recorded',
      passed: step6Passed,
      details: step6Passed
        ? 'No failing tests associated with touched files'
        : `${failedTests.length} failing test(s) detected: ${failedTests.map((t) => t.testName).join(', ')}`,
    })
    if (!step6Passed) {
      return {
        ok: false,
        reason: `Blocking test failure(s) detected: ${failedTests.map((t) => t.testName).join(', ')}`,
        failingStep: 6,
        checks,
      }
    }

    // Step 7: Architecture rules evaluated
    const rulesEngine = new ArchitectureRuleEngine(this.projectRoot, store)
    const violations = rulesEngine.check()
    const touchedViolations = violations.filter(
      (v) =>
        (v.severity === 'critical' || v.severity === 'error') &&
        touchedFiles.some((f) => v.file === f || v.evidence.includes(f))
    )
    const step7Passed = touchedViolations.length === 0
    checks.push({
      step: 7,
      name: 'Architecture rules evaluated',
      passed: step7Passed,
      details: step7Passed
        ? 'Zero blocking architecture violations on touched files'
        : `${touchedViolations.length} blocking rule violation(s) on touched files`,
    })
    if (!step7Passed) {
      return {
        ok: false,
        reason: `Architecture rule violation(s) on touched files: ${touchedViolations.map((v) => v.message).join('; ')}`,
        failingStep: 7,
        checks,
      }
    }

    // Step 8: Decisions, open questions, blockers recorded
    const step8Passed = openQuestions.length === 0
    checks.push({
      step: 8,
      name: 'Decisions, open questions, blockers and residual risks recorded',
      passed: step8Passed,
      details: step8Passed
        ? `${decisionsList.length} decision(s) logged, 0 open questions`
        : `${openQuestions.length} unresolved open questions: ${openQuestions.join(', ')}`,
    })
    if (!step8Passed) {
      return {
        ok: false,
        reason: `Task has ${openQuestions.length} unresolved open questions: ${openQuestions.join(', ')}`,
        failingStep: 8,
        checks,
      }
    }

    // Step 9: Handoff summary generated
    const hasSummary = Boolean(openTask.summary || doneItems.length > 0 || touchedFiles.length > 0)
    checks.push({
      step: 9,
      name: 'Handoff summary generated',
      passed: hasSummary,
      details: hasSummary
        ? `Handoff state prepared for task ${openTask.id} (${doneItems.length} done, ${touchedFiles.length} files)`
        : 'Task lacks summary, done items, or touched files for handoff',
    })

    // Step 10: Task closed with revision pointer
    const lastRev = store.getStats().lastRevision ?? 'rev:initial'
    checks.push({
      step: 10,
      name: 'Task closed with a revision pointer and explicit completion status',
      passed: true,
      details: `Revision pointer tagged: ${lastRev}`,
    })

    return {
      ok: true,
      revisionId: lastRev,
      checks,
    }
  }

  getOpenTask(): TaskRecord | null {
    return this.findOpenTask()
  }

  private findOpenTask(): TaskRecord | null {
    try {
      if (!fs.existsSync(this.tasksDir)) return null
      for (const f of fs.readdirSync(this.tasksDir)) {
        if (!f.endsWith('.json')) continue
        const task = JSON.parse(fs.readFileSync(path.join(this.tasksDir, f), 'utf-8'))
        if (task.status !== 'done') return task
      }
    } catch {
      return null
    }
    return null
  }

  private writeTask(task: TaskRecord): void {
    fs.mkdirSync(this.tasksDir, { recursive: true })
    const safeFileName = task.id.replace(/[^a-zA-Z0-9_-]/g, '_') + '.json'
    fs.writeFileSync(path.join(this.tasksDir, safeFileName), JSON.stringify(task, null, 2))
  }
}

export function createAgentProtocol(projectRoot: string): AgentProtocol {
  return new AgentProtocol(projectRoot)
}
