import * as fs from 'fs'
import * as path from 'path'
import * as crypto from 'crypto'
import { ChangeJournal } from './journal'
import { ChangeJournalRecord, WatcherStatus } from './types'
import { GraphTransactionService } from '../transaction/service'
import { Pipeline } from '../pipeline/pipeline'
import { AgentBridge } from './agent-bridge'
import { JsonlStore } from '../store/jsonl'
import { DB } from '../store/db'

export const DEFAULT_IGNORED_DIRS = new Set([
  'node_modules',
  '.esc',
  'dist',
  '.git',
  '.next',
  'build',
  'coverage',
  '.turbo',
  'out',
])

export const IGNORED_FILE_PATTERNS = [
  /^\.env(\..+)?$/,
  /^\.DS_Store$/,
  /.*\.tmp$/,
  /.*~$/,
  /^\.#.*$/,
  /.*\.swp$/,
]

/** Node content for change detection; the time of the last scan is not a change. */
function nodeContent(node: object): string {
  return JSON.stringify({ ...node, lastAnalyzed: undefined })
}

export interface WatcherOptions {
  projectRoot: string
  scope?: string
  repoId?: string
  worktreeId?: string
  debounceMs?: number
  maxCoalesceWindowMs?: number
  reconcileIntervalMs?: number
  transactionService?: GraphTransactionService
}

export class RepositoryWatcher {
  private readonly projectRoot: string
  private readonly scope: string
  private readonly repoId: string
  private readonly worktreeId: string
  private readonly debounceMs: number
  private readonly maxCoalesceWindowMs: number
  private readonly reconcileIntervalMs: number

  private journal: ChangeJournal
  private transactionService: GraphTransactionService
  private ownedDb?: DB
  private fsWatcher?: fs.FSWatcher
  private reconcileTimer?: NodeJS.Timeout
  private heartbeatTimer?: NodeJS.Timeout
  private commitQueue: Promise<unknown> = Promise.resolve()

  private isRunning = false
  private lastReconciledAt?: string
  private lastCommittedRevision?: number
  private lastCommittedFingerprint?: string

  private lockFilePath: string

  constructor(options: WatcherOptions) {
    this.projectRoot = path.resolve(options.projectRoot)
    this.scope = options.scope ?? '.'
    this.repoId = options.repoId ?? 'repo-main'
    this.worktreeId = options.worktreeId ?? 'worktree-default'
    this.debounceMs = options.debounceMs ?? 1000
    this.maxCoalesceWindowMs = options.maxCoalesceWindowMs ?? 10000
    this.reconcileIntervalMs = options.reconcileIntervalMs ?? 600000 // 10 minutes

    const syncDir = path.join(this.projectRoot, '.esc', 'sync')
    if (!fs.existsSync(syncDir)) {
      fs.mkdirSync(syncDir, { recursive: true })
    }
    this.lockFilePath = path.join(syncDir, 'watcher.lock')

    this.journal = new ChangeJournal({
      projectRoot: this.projectRoot,
      debounceMs: this.debounceMs,
      maxCoalesceWindowMs: this.maxCoalesceWindowMs,
    })

    if (options.transactionService) {
      this.transactionService = options.transactionService
    } else {
      const store = new JsonlStore(this.projectRoot)
      const dbPath = path.join(this.projectRoot, '.esc', 'database.sqlite')
      const db = new DB(dbPath)
      this.ownedDb = db
      this.transactionService = new GraphTransactionService(this.projectRoot, store, db)
    }

    this.journal.setFlushCallback(async (records) => {
      await this.processFlushedRecords(records)
    })
  }

  public shouldIgnore(relPath: string): boolean {
    const normalized = relPath.replace(/\\/g, '/')
    const parts = normalized.split('/')
    if (parts.some((p) => DEFAULT_IGNORED_DIRS.has(p))) {
      return true
    }
    const filename = path.basename(normalized)
    return IGNORED_FILE_PATTERNS.some((pat) => pat.test(filename))
  }

  public calculateFileHash(fullPath: string): string | undefined {
    try {
      if (!fs.existsSync(fullPath)) return undefined
      const stat = fs.statSync(fullPath)
      if (stat.isDirectory()) return undefined
      const buf = fs.readFileSync(fullPath)
      return crypto.createHash('sha256').update(buf).digest('hex')
    } catch {
      return undefined
    }
  }

  public calculateSourceFingerprint(): { fingerprint: string; fileMap: Map<string, string> } {
    const fileMap = new Map<string, string>()

    const walk = (dir: string) => {
      try {
        const entries = fs.readdirSync(dir, { withFileTypes: true })
        for (const entry of entries) {
          const fullPath = path.join(dir, entry.name)
          const relPath = path.relative(this.projectRoot, fullPath).replace(/\\/g, '/')
          if (this.shouldIgnore(relPath)) continue

          if (entry.isDirectory()) {
            walk(fullPath)
          } else if (entry.isFile()) {
            const hash = this.calculateFileHash(fullPath)
            if (hash) {
              fileMap.set(relPath, hash)
            }
          }
        }
      } catch {
        // Directory read error
      }
    }

    walk(this.projectRoot)

    const sortedKeys = Array.from(fileMap.keys()).sort()
    const contentList = sortedKeys.map((k) => `${k}:${fileMap.get(k)}`).join('\n')
    const fingerprint = crypto.createHash('sha256').update(contentList).digest('hex')
    return { fingerprint, fileMap }
  }

  private acquireLock(): boolean {
    const now = Date.now()
    if (fs.existsSync(this.lockFilePath)) {
      try {
        const content = fs.readFileSync(this.lockFilePath, 'utf-8')
        const lockData = JSON.parse(content)
        const isRecent = now - lockData.heartbeatAt < 30000 // 30s threshold
        if (isRecent && lockData.pid !== process.pid) {
          // Check if process is actually running
          try {
            process.kill(lockData.pid, 0)
            return false // Active process holds lock
          } catch {
            // Process dead, can recover stale lock
          }
        }
      } catch {
        // Corrupt lock file, can overwrite
      }
    }

    const lockData = {
      pid: process.pid,
      startedAt: now,
      heartbeatAt: now,
      repoId: this.repoId,
      worktreeId: this.worktreeId,
      lastReconciledAt: this.lastReconciledAt,
      lastCommittedRevision: this.lastCommittedRevision,
      sourceFingerprint: this.lastCommittedFingerprint,
    }
    fs.writeFileSync(this.lockFilePath, JSON.stringify(lockData, null, 2), 'utf-8')

    this.heartbeatTimer = setInterval(() => {
      try {
        if (fs.existsSync(this.lockFilePath)) {
          const data = JSON.parse(fs.readFileSync(this.lockFilePath, 'utf-8'))
          data.heartbeatAt = Date.now()
          if (this.lastReconciledAt) data.lastReconciledAt = this.lastReconciledAt
          if (this.lastCommittedRevision !== undefined) data.lastCommittedRevision = this.lastCommittedRevision
          if (this.lastCommittedFingerprint) data.sourceFingerprint = this.lastCommittedFingerprint
          fs.writeFileSync(this.lockFilePath, JSON.stringify(data, null, 2), 'utf-8')
        }
      } catch {
        // Heartbeat failure
      }
    }, 5000)
    if (this.heartbeatTimer.unref) {
      this.heartbeatTimer.unref()
    }

    return true
  }

  private releaseLock(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer)
      this.heartbeatTimer = undefined
    }
    try {
      if (fs.existsSync(this.lockFilePath)) {
        const content = fs.readFileSync(this.lockFilePath, 'utf-8')
        const lockData = JSON.parse(content)
        if (lockData.pid === process.pid) {
          fs.unlinkSync(this.lockFilePath)
        }
      }
    } catch {
      // Ignore cleanup error
    }
  }

  public async start(): Promise<boolean> {
    if (this.isRunning) return true

    if (!this.acquireLock()) {
      return false
    }

    this.isRunning = true

    // Initial reconciliation
    await this.reconcile()

    const normScope =
      this.scope && this.scope !== '.'
        ? this.scope.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/$/, '')
        : null

    try {
      this.fsWatcher = fs.watch(this.projectRoot, { recursive: true }, (_eventType, filename) => {
        if (!filename) return
        const fullPath = path.resolve(this.projectRoot, filename)
        const relPath = path.relative(this.projectRoot, fullPath).replace(/\\/g, '/')
        if (this.shouldIgnore(relPath)) return
        if (normScope && relPath !== normScope && !relPath.startsWith(`${normScope}/`)) return

        const exists = fs.existsSync(fullPath)
        const fileHash = exists ? this.calculateFileHash(fullPath) : undefined
        const changeType = exists ? 'modify' : 'delete'

        this.journal.append({
          path: relPath,
          type: changeType,
          fileHash,
        })
      })
    } catch (err) {
      console.error('[RepositoryWatcher] Failed to start fs.watch:', err)
    }

    // Periodic reconciliation tick
    if (this.reconcileIntervalMs > 0) {
      this.reconcileTimer = setInterval(() => {
        this.reconcile().catch((err) => {
          console.error('[RepositoryWatcher] Periodic reconcile error:', err)
        })
      }, this.reconcileIntervalMs)
      if (this.reconcileTimer.unref) {
        this.reconcileTimer.unref()
      }
    }

    return true
  }

  public stop(): void {
    this.isRunning = false
    if (this.fsWatcher) {
      this.fsWatcher.close()
      this.fsWatcher = undefined
    }
    if (this.reconcileTimer) {
      clearInterval(this.reconcileTimer)
      this.reconcileTimer = undefined
    }
    this.journal.close()
    this.releaseLock()
    if (this.ownedDb) {
      try {
        this.ownedDb.close()
      } catch {}
      this.ownedDb = undefined
    }
  }

  private enqueueCommit<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.commitQueue.then(fn, fn)
    this.commitQueue = run.then(
      () => undefined,
      () => undefined
    )
    return run
  }

  public async processFlushedRecords(records: ChangeJournalRecord[]): Promise<void> {
    if (records.length === 0) return

    await this.enqueueCommit(async () => {
      const { fingerprint } = this.calculateSourceFingerprint()
      if (fingerprint === this.lastCommittedFingerprint) {
        this.journal.markIgnored(records.map((r) => r.eventId))
        return
      }

      await this.performStructuralCommit(fingerprint, records)
    })
  }

  private async performStructuralCommit(
    newFingerprint: string,
    records: ChangeJournalRecord[]
  ): Promise<number | undefined> {
    try {
      await this.transactionService.recoverInterruptedCommit()
      const storeBefore = new JsonlStore(this.projectRoot)
      const prevNodeMap = new Map(storeBefore.getNodes().map((n) => [n.id, nodeContent(n)]))
      const prevEdgeMap = new Map(storeBefore.getEdges().map((e) => [`${e.from}->${e.to}->${e.kind}`, JSON.stringify(e)]))

      // Run deterministic model-free structural pipeline and always close its DB handle
      const pipeline = new Pipeline({
        projectRoot: this.projectRoot,
        fullScan: false,
        noLlm: true,
        skipRevisionAppend: true,
        scope: this.scope,
      })

      try {
        await pipeline.run()
      } finally {
        pipeline.close()
      }

      const currentRev = this.transactionService.getCurrentRevision()
      // The same source can legitimately be committed again (a revert), so the parent is part of the id
      const opId = `sync:${newFingerprint.slice(0, 16)}:r${currentRev}`

      // Compute true incremental delta rather than re-committing the entire repository
      const storeAfter = new JsonlStore(this.projectRoot)
      const afterNodes = storeAfter.getNodes()
      const afterEdges = storeAfter.getEdges()
      const afterNodeIds = new Set(afterNodes.map((n) => n.id))
      const afterEdgeKeys = new Set(afterEdges.map((e) => `${e.from}->${e.to}->${e.kind}`))

      const upsertNodes = afterNodes.filter((n) => prevNodeMap.get(n.id) !== nodeContent(n))
      const deleteNodeIds = Array.from(prevNodeMap.keys()).filter((id) => !afterNodeIds.has(id))
      const upsertEdges = afterEdges.filter((e) => prevEdgeMap.get(`${e.from}->${e.to}->${e.kind}`) !== JSON.stringify(e))
      const deleteEdgeIds = Array.from(prevEdgeMap.keys()).filter((k) => !afterEdgeKeys.has(k))

      // Restarting on an unchanged tree: HEAD already describes this source
      const head = this.transactionService.getHeadManifest()
      const hasChanges =
        upsertNodes.length + deleteNodeIds.length + upsertEdges.length + deleteEdgeIds.length > 0
      if (!hasChanges && head?.source_commit === newFingerprint && head.scope === this.scope) {
        this.lastCommittedRevision = currentRev
        this.lastCommittedFingerprint = newFingerprint
        this.journal.markIgnored(records.map((r) => r.eventId))
        return currentRev
      }

      const commitResult = await this.transactionService.commit({
        expectedRevision: currentRev,
        operationId: opId,
        actor: { id: 'esc:watcher', principalType: 'service' },
        delta: {
          upsertNodes,
          deleteNodeIds,
          upsertEdges,
          deleteEdgeIds,
        },
        sourceCommit: newFingerprint,
        scope: this.scope,
      })

      this.lastCommittedRevision = commitResult.revision
      this.lastCommittedFingerprint = newFingerprint
      this.lastReconciledAt = new Date().toISOString()

      this.journal.markCommitted(
        records.map((r) => r.eventId),
        commitResult.revision
      )

      // Auto-queue semantic assessment for attached agent sessions or live watcher mode
      if (upsertNodes.length > 0 || deleteNodeIds.length > 0) {
        this.maybeQueueAgentAssessment(commitResult.revision, newFingerprint, upsertNodes.map((n) => n.id), records)
      }

      return commitResult.revision
    } catch (err) {
      console.error('[RepositoryWatcher] Structural commit error:', err)
      return undefined
    }
  }

  private maybeQueueAgentAssessment(
    revision: number,
    fingerprint: string,
    changedNodeIds: string[],
    records: ChangeJournalRecord[]
  ): void {
    try {
      const syncDir = path.join(this.projectRoot, '.esc', 'sync')
      const configPath = path.join(syncDir, 'config.json')
      const sessionsPath = path.join(syncDir, 'agent-sessions.json')
      let watcherEnabled = false
      if (fs.existsSync(configPath)) {
        const cfg = JSON.parse(fs.readFileSync(configPath, 'utf-8'))
        watcherEnabled = Boolean(cfg?.enabled)
      }
      let hasActiveSession = false
      if (fs.existsSync(sessionsPath)) {
        const sessions = JSON.parse(fs.readFileSync(sessionsPath, 'utf-8'))
        if (Array.isArray(sessions)) {
          hasActiveSession = sessions.some((s: any) => s?.expiresAt && Date.parse(s.expiresAt) > Date.now())
        }
      }
      if (!watcherEnabled && !hasActiveSession) return

      const bridge = new AgentBridge({
        projectRoot: this.projectRoot,
        transactionService: this.transactionService,
        watcher: this,
      })
      const changedPaths = records.map((r) => r.path).filter(Boolean)
      const primaryPath = changedPaths[0] || this.scope || '.'
      bridge.queueRequest({
        changeSetId: `cs-rev-${revision}`,
        source: {
          path: primaryPath,
          fileHash: fingerprint,
          mtimeMs: Date.now(),
          sizeBytes: 0,
        },
        reason: 'checkpoint',
        diffSummary: `Watcher committed rev-${revision} covering ${changedPaths.length || changedNodeIds.length} changed path(s): ${changedPaths.slice(0, 8).join(', ')}`,
        evidenceRefs: changedNodeIds.slice(0, 50),
      })
    } catch {
      // Non-fatal if assessment queueing fails
    }
  }

  public async reconcile(): Promise<{ reconciled: boolean; revision?: number; fingerprint: string }> {
    return this.enqueueCommit(async () => {
      const { fingerprint } = this.calculateSourceFingerprint()
      this.lastReconciledAt = new Date().toISOString()

      if (fingerprint === this.lastCommittedFingerprint) {
        return { reconciled: false, revision: this.lastCommittedRevision, fingerprint }
      }

      const pending = this.journal.flushAll()
      const rev = await this.performStructuralCommit(fingerprint, pending)
      return { reconciled: true, revision: rev, fingerprint }
    })
  }

  public getStatus(): WatcherStatus {
    const stats = this.journal.getStats()
    return {
      enabled: this.isRunning,
      running: this.isRunning,
      mode: 'hybrid',
      scope: this.scope,
      repoId: this.repoId,
      worktreeId: this.worktreeId,
      pendingCount: stats.pending,
      lastReconciledAt: this.lastReconciledAt,
      lastCommittedRevision: this.lastCommittedRevision,
      sourceFingerprint: this.lastCommittedFingerprint,
      eventsSeen: stats.seen,
      eventsCoalesced: stats.coalesced,
      eventsDropped: stats.dropped,
      pid: this.isRunning ? process.pid : undefined,
    }
  }

  public getJournal(): ChangeJournal {
    return this.journal
  }
}
