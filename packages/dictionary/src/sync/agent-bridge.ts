import * as fs from 'fs'
import * as path from 'path'
import * as crypto from 'crypto'
import { SourceIdentity, SourceFingerprintProvider } from './types'
import { ClaimRecord, createInferredClaim } from '../model/claim'
import { ErrorTaxonomy } from '../core/errorTaxonomy'
import { Ledger } from '../core/ledger'
import { Confidence, Source } from '../core/types'
import { GraphTransactionService } from '../transaction/service'
import { SecurityAuthorizer } from '../security/authorizer'

export type AssessmentState =
  | 'pending_agent'
  | 'offered'
  | 'accepted'
  | 'recorded'
  | 'deferred'
  | 'rejected'
  | 'superseded'
  | 'skipped'

export interface AgentCapabilityHandshake {
  sessionId: string
  agentId: string
  source: { repoId: string; worktreeId: string }
  taskId?: string
  capabilities: readonly ('assessment.pull' | 'assessment.submit' | 'task.hooks')[]
  protocolVersion: '1.3'
  expiresAt: string
}

export interface SemanticAssessmentRequest {
  requestId: string
  changeSetId: string
  source: SourceIdentity
  taskId?: string
  schemaVersion: '1.3'
  reason: 'checkpoint' | 'implementation_submitted' | 'explicit'
  diffSummary: string
  evidenceRefs: readonly string[]
  maxTokens: number
  state?: AssessmentState
}

export interface SemanticAssessment {
  requestId: string
  changeSetId: string
  sourceFingerprint: string
  agentSessionId: string
  taskId?: string
  intent?: string
  behaviorSummary: string
  candidateAffectedFlows?: readonly string[]
  rationale?: string
  proposedDecisions?: readonly string[]
  reportedTestCommands?: readonly string[]
  risks?: readonly string[]
  openQuestions?: readonly string[]
}

export interface AgentBridgeOptions {
  projectRoot: string
  transactionService: GraphTransactionService
  watcher?: SourceFingerprintProvider
  maxAssessmentCallsPerSession?: number
  maxAssessmentTokens?: number
}

export interface AgentBridgeSubmitResult {
  schema_version: '1.3'
  request_id: string
  change_set_id: string
  status: 'recorded'
  graph_revision: number
  recorded_claim_ids: string[]
  provenance: 'inferred'
  attribution: 'agent_reported'
  verification: 'unverified'
}

export class AgentBridge {
  private readonly projectRoot: string
  private readonly transactionService: GraphTransactionService
  private readonly watcher?: SourceFingerprintProvider
  private readonly sessionsFile: string
  private readonly requestsFile: string
  private readonly maxAssessmentCallsPerSession: number
  private readonly maxAssessmentTokens: number

  private sessions: Map<string, AgentCapabilityHandshake> = new Map()
  private requests: Map<string, SemanticAssessmentRequest> = new Map()
  private sessionCallCounts: Map<string, number> = new Map()

  constructor(options: AgentBridgeOptions) {
    this.projectRoot = path.resolve(options.projectRoot)
    this.transactionService = options.transactionService
    this.watcher = options.watcher
    this.maxAssessmentCallsPerSession = options.maxAssessmentCallsPerSession ?? 50
    this.maxAssessmentTokens = options.maxAssessmentTokens ?? 800

    const syncDir = path.join(this.projectRoot, '.esc', 'sync')
    if (!fs.existsSync(syncDir)) {
      fs.mkdirSync(syncDir, { recursive: true })
    }
    this.sessionsFile = path.join(syncDir, 'agent-sessions.json')
    this.requestsFile = path.join(syncDir, 'assessment-requests.json')

    this.loadState()
  }

  private loadState(): void {
    if (fs.existsSync(this.sessionsFile)) {
      try {
        const raw = JSON.parse(fs.readFileSync(this.sessionsFile, 'utf-8'))
        for (const s of raw) {
          this.sessions.set(s.sessionId, s)
        }
      } catch {
        // Ignore load error
      }
    }

    if (fs.existsSync(this.requestsFile)) {
      try {
        const raw = JSON.parse(fs.readFileSync(this.requestsFile, 'utf-8'))
        for (const r of raw) {
          this.requests.set(r.requestId, r)
        }
      } catch {
        // Ignore load error
      }
    }
  }

  private persistState(): void {
    try {
      fs.writeFileSync(this.sessionsFile, JSON.stringify(Array.from(this.sessions.values()), null, 2), 'utf-8')
      fs.writeFileSync(this.requestsFile, JSON.stringify(Array.from(this.requests.values()), null, 2), 'utf-8')
    } catch {
      // Ignore write errors
    }
  }

  public register(
    input: {
      agentId: string
      repoId: string
      worktreeId: string
      taskId?: string
      capabilities: readonly ('assessment.pull' | 'assessment.submit' | 'task.hooks')[]
      protocolVersion?: '1.3'
      ttlSecondsRequested?: number
    },
    _principal: string = 'local-user'
  ): AgentCapabilityHandshake {
    if (!input.agentId || !input.repoId || !input.worktreeId) {
      throw ErrorTaxonomy.invalidContract('Missing required agent registration parameters')
    }

    // Clamp TTL: minimum 60s, maximum 3600s, default 900s
    const reqTtl = input.ttlSecondsRequested ?? 900
    const permittedTtl = Math.max(60, Math.min(3600, reqTtl))
    const now = Date.now()
    const expiresAt = new Date(now + permittedTtl * 1000).toISOString()
    const sessionId = `session:agent-${crypto.randomBytes(6).toString('hex')}`

    const handshake: AgentCapabilityHandshake = {
      sessionId,
      agentId: input.agentId,
      source: { repoId: input.repoId, worktreeId: input.worktreeId },
      taskId: input.taskId,
      capabilities: input.capabilities,
      protocolVersion: '1.3',
      expiresAt,
    }

    this.sessions.set(sessionId, handshake)
    this.sessionCallCounts.set(sessionId, 0)
    this.persistState()

    return handshake
  }

  public getSession(sessionId: string): AgentCapabilityHandshake | undefined {
    const session = this.sessions.get(sessionId)
    if (!session) return undefined

    const expiresTime = new Date(session.expiresAt).getTime()
    if (Date.now() > expiresTime) {
      this.sessions.delete(sessionId)
      this.persistState()
      return undefined
    }

    return session
  }

  public queueRequest(input: {
    changeSetId: string
    source: SourceIdentity
    taskId?: string
    reason: 'checkpoint' | 'implementation_submitted' | 'explicit'
    diffSummary: string
    evidenceRefs: readonly string[]
    maxTokens?: number
  }): SemanticAssessmentRequest {
    const requestId = `enrich:${input.taskId ?? 'global'}-${crypto.randomBytes(4).toString('hex')}`
    const boundedTokens = Math.min(800, input.maxTokens ?? 800)

    const boundedDiffSummary = SecurityAuthorizer.redactSecrets(
      SecurityAuthorizer.sanitizeUntrustedText(input.diffSummary.slice(0, 2000))
    )

    const request: SemanticAssessmentRequest = {
      requestId,
      changeSetId: input.changeSetId,
      source: input.source,
      taskId: input.taskId,
      schemaVersion: '1.3',
      reason: input.reason,
      diffSummary: boundedDiffSummary, // bounded + sanitized summary
      evidenceRefs: input.evidenceRefs.slice(0, 50),
      maxTokens: boundedTokens,
      state: 'pending_agent',
    }

    this.requests.set(requestId, request)
    this.persistState()
    return request
  }

  public pullPending(sessionId: string, limit: number = 5): SemanticAssessmentRequest[] {
    const session = this.getSession(sessionId)
    if (!session) {
      throw ErrorTaxonomy.securityViolation('Invalid or expired agent session handle')
    }
    if (!session.capabilities.includes('assessment.pull')) {
      throw ErrorTaxonomy.securityViolation('Agent session lacks assessment.pull capability')
    }

    const results: SemanticAssessmentRequest[] = []
    for (const req of this.requests.values()) {
      if (req.state !== 'pending_agent' && req.state !== 'offered') continue

      // Scope match
      if (session.taskId && req.taskId && session.taskId !== req.taskId) {
        continue
      }

      req.state = 'offered'
      results.push(req)
      if (results.length >= limit) break
    }

    this.persistState()
    return results
  }

  public async submit(
    assessment: SemanticAssessment,
    operationId: string
  ): Promise<AgentBridgeSubmitResult> {
    const session = this.getSession(assessment.agentSessionId)
    if (!session) {
      throw ErrorTaxonomy.securityViolation('Invalid or expired agent session handle')
    }
    if (!session.capabilities.includes('assessment.submit')) {
      throw ErrorTaxonomy.securityViolation('Agent session lacks assessment.submit capability')
    }

    const request = this.requests.get(assessment.requestId)
    if (!request) {
      throw ErrorTaxonomy.notFound('SemanticAssessmentRequest', assessment.requestId)
    }
    if (session.taskId && request.taskId && session.taskId !== request.taskId) {
      throw ErrorTaxonomy.securityViolation('Agent session taskId does not match assessment request')
    }
    if (request.state === 'superseded') {
      throw ErrorTaxonomy.assessmentSuperseded(request.source.fileHash)
    }

    // Verify source fingerprint hasn't changed (§ 10.8, H.4)
    let currentFingerprint = request.source.fileHash
    if (this.watcher) {
      const { fingerprint } = this.watcher.calculateSourceFingerprint()
      currentFingerprint = fingerprint
    }

    if (assessment.sourceFingerprint !== currentFingerprint) {
      request.state = 'superseded'
      this.persistState()
      throw ErrorTaxonomy.assessmentSuperseded(currentFingerprint)
    }

    // Rate and token budget checks
    const calls = (this.sessionCallCounts.get(assessment.agentSessionId) ?? 0) + 1
    if (calls > this.maxAssessmentCallsPerSession) {
      throw ErrorTaxonomy.securityViolation(
        `Agent session exceeded max assessment calls (${this.maxAssessmentCallsPerSession})`
      )
    }
    const estTokens = Math.ceil(
      (
        (assessment.behaviorSummary || '') +
        (assessment.intent || '') +
        (assessment.rationale || '')
      ).length / 4
    )
    if (estTokens > this.maxAssessmentTokens) {
      throw ErrorTaxonomy.invalidContract(
        `Assessment exceeds max token budget (${estTokens} > ${this.maxAssessmentTokens})`
      )
    }
    this.sessionCallCounts.set(assessment.agentSessionId, calls)

    // Build unverified inferred claim records (§ 6, § 10.8)
    const claims: ClaimRecord[] = []
    const _now = new Date().toISOString()
    const _scope = `scope:${session.source.repoId}`

    const stableTime = new Date(request.source.mtimeMs ?? 0).toISOString()

    if (assessment.intent) {
      claims.push(
        createInferredClaim({
          id: `claim:intent:${assessment.requestId}`,
          subjectId: assessment.taskId ?? 'task:current',
          predicate: 'has_intent',
          value: SecurityAuthorizer.redactSecrets(SecurityAuthorizer.sanitizeUntrustedText(assessment.intent)),
          attribution: 'agent_reported',
          confidence: 0.8,
          evidenceIds: request.evidenceRefs as string[],
          validFrom: stableTime,
        })
      )
    }

    if (assessment.behaviorSummary) {
      claims.push(
        createInferredClaim({
          id: `claim:behavior:${assessment.requestId}`,
          subjectId: assessment.taskId ?? 'task:current',
          predicate: 'has_behavior_summary',
          value: SecurityAuthorizer.redactSecrets(SecurityAuthorizer.sanitizeUntrustedText(assessment.behaviorSummary)),
          attribution: 'agent_reported',
          confidence: 0.85,
          evidenceIds: request.evidenceRefs as string[],
          validFrom: stableTime,
        })
      )
    }

    // Proposed decisions remain candidate proposals, NOT approved declared decisions (§ 10.8)
    if (assessment.proposedDecisions) {
      assessment.proposedDecisions.forEach((dec, idx) => {
        claims.push(
          createInferredClaim({
            id: `claim:decision:${assessment.requestId}:${idx}`,
            subjectId: assessment.taskId ?? 'task:current',
            predicate: 'candidate_architecture_decision',
            value: SecurityAuthorizer.redactSecrets(SecurityAuthorizer.sanitizeUntrustedText(dec)),
            attribution: 'agent_reported',
            confidence: 0.7,
            evidenceIds: request.evidenceRefs as string[],
            validFrom: stableTime,
          })
        )
      })
    }

    // Reported test commands remain unverified agent statements until corroborated (§ 10.8)
    if (assessment.reportedTestCommands) {
      assessment.reportedTestCommands.forEach((cmd, idx) => {
        claims.push(
          createInferredClaim({
            id: `claim:test-cmd:${assessment.requestId}:${idx}`,
            subjectId: assessment.taskId ?? 'task:current',
            predicate: 'reported_test_command_unverified',
            value: cmd,
            attribution: 'agent_reported',
            confidence: 0.6,
            evidenceIds: request.evidenceRefs as string[],
            validFrom: stableTime,
          })
        )
      })
    }

    const currentHead = this.transactionService.getCurrentRevision()
    const commitResult = await this.transactionService.commit({
      expectedRevision: currentHead,
      operationId,
      actor: { id: session.agentId, principalType: 'agent' },
      delta: {
        upsertClaims: claims,
      },
      sourceCommit: currentFingerprint,
      scope: session.source.repoId,
    })

    request.state = 'recorded'
    this.persistState()

    try {
      const ledger = new Ledger(path.join(this.projectRoot, '.esc', 'ledger'))
      ledger.append({
        branch: session.source.repoId,
        commit: currentFingerprint,
        source: Source.Agent,
        confidence: Confidence.Medium,
        evidence: `ASSESSMENT: ${assessment.behaviorSummary}${assessment.intent ? ` | INTENT: ${assessment.intent}` : ''}`,
        agentId: session.agentId,
        taskId: assessment.taskId,
        revision: commitResult.revision,
        eventType: 'assessment_submit',
      })
    } catch {
      // Non-fatal ledger attribution error
    }

    const recordedClaimIds = claims.map((c) => c.id)

    return {
      schema_version: '1.3',
      request_id: assessment.requestId,
      change_set_id: assessment.changeSetId,
      status: 'recorded',
      graph_revision: commitResult.revision,
      recorded_claim_ids: recordedClaimIds,
      provenance: 'inferred',
      attribution: 'agent_reported',
      verification: 'unverified',
    }
  }

  public getPendingRequests(): SemanticAssessmentRequest[] {
    return Array.from(this.requests.values()).filter(
      (r) => r.state === 'pending_agent' || r.state === 'offered'
    )
  }

  public getAllRequests(): SemanticAssessmentRequest[] {
    return Array.from(this.requests.values())
  }
}
