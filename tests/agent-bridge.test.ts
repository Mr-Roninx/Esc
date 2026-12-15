import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import * as os from 'os'
import { AgentBridge } from '../packages/dictionary/src/sync/agent-bridge'
import { GraphTransactionService } from '../packages/dictionary/src/transaction/service'
import { JsonlStore } from '../packages/dictionary/src/store/jsonl'
import { DB } from '../packages/dictionary/src/store/db'
import { RepositoryWatcher } from '../packages/dictionary/src/sync/watcher'

describe('AgentBridge Protocol (§ 10.8, § 13.5, § 16.1.1, Appendix H)', () => {
  let tmpDir: string
  let txService: GraphTransactionService
  let watcher: RepositoryWatcher
  let bridge: AgentBridge

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'esc-bridge-test-'))
    const escDir = path.join(tmpDir, '.esc')
    fs.mkdirSync(escDir, { recursive: true })
    fs.writeFileSync(path.join(escDir, 'config.json'), JSON.stringify({ databasePath: '.esc/db.sqlite' }))

    const store = new JsonlStore(tmpDir)
    const db = new DB(path.join(escDir, 'db.sqlite'))
    txService = new GraphTransactionService(tmpDir, store, db)
    watcher = new RepositoryWatcher({ projectRoot: tmpDir, transactionService: txService })
    bridge = new AgentBridge({
      projectRoot: tmpDir,
      transactionService: txService,
      watcher,
    })
  })

  afterEach(() => {
    watcher.stop()
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    } catch {
      // Ignore cleanup error
    }
  })

  it('registers agent session and enforces server-issued TTL (§ H.2)', () => {
    const handshake = bridge.register({
      agentId: 'agent:claude-3-7-sonnet',
      repoId: 'repo-main',
      worktreeId: 'worktree:dev',
      taskId: 'task:0471',
      capabilities: ['assessment.pull', 'assessment.submit'],
      protocolVersion: '1.3',
      ttlSecondsRequested: 300,
    })

    expect(handshake.sessionId).toMatch(/^session:agent-/)
    expect(handshake.agentId).toBe('agent:claude-3-7-sonnet')
    expect(handshake.protocolVersion).toBe('1.3')
    expect(new Date(handshake.expiresAt).getTime()).toBeGreaterThan(Date.now())

    const retrieved = bridge.getSession(handshake.sessionId)
    expect(retrieved).toBeDefined()
    expect(retrieved?.sessionId).toBe(handshake.sessionId)
  })

  it('queues bounded request and allows authorized pull (§ H.3)', () => {
    const handshake = bridge.register({
      agentId: 'agent:user-agent',
      repoId: 'repo-main',
      worktreeId: 'worktree:dev',
      taskId: 'task:0471',
      capabilities: ['assessment.pull', 'assessment.submit'],
    })

    const req = bridge.queueRequest({
      changeSetId: 'cs:9c11',
      source: {
        path: '.',
        fileHash: 'sha256:fake-hash',
        mtimeMs: Date.now(),
        sizeBytes: 100,
      },
      taskId: 'task:0471',
      reason: 'implementation_submitted',
      diffSummary: 'Modified auth/login.ts',
      evidenceRefs: ['file:src/auth/login.ts'],
      maxTokens: 1200, // exceeds max 800 token budget
    })

    // Strict boundedness: maxTokens clamped to <= 800 (§ 10.8)
    expect(req.maxTokens).toBe(800)
    expect(req.schemaVersion).toBe('1.3')

    const pulled = bridge.pullPending(handshake.sessionId, 5)
    expect(pulled.length).toBe(1)
    expect(pulled[0].requestId).toBe(req.requestId)
  })

  it('submits assessment and records inferred claims with agent_reported attribution (§ 10.8, § H.4)', async () => {
    const srcDir = path.join(tmpDir, 'src')
    fs.mkdirSync(srcDir, { recursive: true })
    fs.writeFileSync(path.join(srcDir, 'auth.ts'), 'export const auth = true;\n')

    const { fingerprint } = watcher.calculateSourceFingerprint()

    const handshake = bridge.register({
      agentId: 'agent:user-coding-agent',
      repoId: 'repo-main',
      worktreeId: 'worktree:dev',
      taskId: 'task:0471',
      capabilities: ['assessment.pull', 'assessment.submit'],
    })

    const req = bridge.queueRequest({
      changeSetId: 'cs:9c11',
      source: {
        path: '.',
        fileHash: fingerprint,
        mtimeMs: Date.now(),
        sizeBytes: 200,
      },
      taskId: 'task:0471',
      reason: 'implementation_submitted',
      diffSummary: 'Added auth.ts',
      evidenceRefs: ['file:src/auth.ts'],
    })

    const result = await bridge.submit(
      {
        requestId: req.requestId,
        changeSetId: req.changeSetId,
        sourceFingerprint: fingerprint,
        agentSessionId: handshake.sessionId,
        intent: 'Introduce server-managed login sessions',
        behaviorSummary: 'Login creates a session, and requests validate that session.',
        proposedDecisions: ['Consider HTTP-only session cookies; review with owner.'],
        reportedTestCommands: ['npm test -- auth.test.ts'],
        risks: ['Session expiry behavior not independently verified'],
        openQuestions: ['Confirm session lifetime with maintainer'],
      },
      'op:assessment-0471'
    )

    expect(result.status).toBe('recorded')
    expect(result.provenance).toBe('inferred')
    expect(result.attribution).toBe('agent_reported')
    expect(result.verification).toBe('unverified')
    expect(result.recorded_claim_ids.length).toBeGreaterThan(0)
    expect(result.graph_revision).toBeGreaterThan(0)
  })

  it('rejects submission with ASSESSMENT_SUPERSEDED if source fingerprint changes (§ H.4)', async () => {
    const srcDir = path.join(tmpDir, 'src')
    fs.mkdirSync(srcDir, { recursive: true })
    fs.writeFileSync(path.join(srcDir, 'auth.ts'), 'export const auth = 1;\n')

    const handshake = bridge.register({
      agentId: 'agent:user-agent',
      repoId: 'repo-main',
      worktreeId: 'worktree:dev',
      capabilities: ['assessment.submit'],
    })

    const req = bridge.queueRequest({
      changeSetId: 'cs:1111',
      source: {
        path: '.',
        fileHash: 'sha256:old-fingerprint',
        mtimeMs: Date.now(),
        sizeBytes: 100,
      },
      reason: 'checkpoint',
      diffSummary: 'Changes',
      evidenceRefs: [],
    })

    // Modify source on disk to simulate newer edit
    fs.writeFileSync(path.join(srcDir, 'auth.ts'), 'export const auth = 2;\n')

    await expect(
      bridge.submit(
        {
          requestId: req.requestId,
          changeSetId: req.changeSetId,
          sourceFingerprint: 'sha256:old-fingerprint', // Stale!
          agentSessionId: handshake.sessionId,
          behaviorSummary: 'Stale assessment',
        },
        'op:stale-op'
      )
    ).rejects.toThrowError(/ASSESSMENT_SUPERSEDED/)
  })
})
