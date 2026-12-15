import * as fs from 'fs'
import * as path from 'path'
import { RepositoryWatcher } from './watcher'
import { WatcherStatus, SyncConfig, SyncMode } from './types'
import { GraphTransactionService } from '../transaction/service'

export interface OrchestratorOptions {
  projectRoot: string
  transactionService?: GraphTransactionService
}

export class SyncOrchestrator {
  private readonly projectRoot: string
  private readonly configPath: string
  private readonly statePath: string
  private watcher?: RepositoryWatcher
  private transactionService?: GraphTransactionService

  constructor(options: OrchestratorOptions) {
    this.projectRoot = path.resolve(options.projectRoot)
    const syncDir = path.join(this.projectRoot, '.esc', 'sync')
    if (!fs.existsSync(syncDir)) {
      fs.mkdirSync(syncDir, { recursive: true })
    }
    this.configPath = path.join(syncDir, 'config.json')
    this.statePath = path.join(syncDir, 'state.json')
    this.transactionService = options.transactionService
  }

  public loadConfig(): SyncConfig {
    if (fs.existsSync(this.configPath)) {
      try {
        const raw = fs.readFileSync(this.configPath, 'utf-8')
        return JSON.parse(raw) as SyncConfig
      } catch {
        // Fallback on corrupt
      }
    }
    return {
      enabled: false,
      mode: 'hybrid',
      scope: '.',
      repoId: 'repo-main',
      worktreeId: 'worktree-default',
    }
  }

  public saveConfig(config: SyncConfig): void {
    fs.writeFileSync(this.configPath, JSON.stringify(config, null, 2), 'utf-8')
  }

  public async enable(options?: {
    scope?: string
    mode?: SyncMode
    debounceMs?: number
  }): Promise<WatcherStatus> {
    const current = this.loadConfig()
    const updated: SyncConfig = {
      ...current,
      enabled: true,
      mode: options?.mode ?? current.mode ?? 'hybrid',
      scope: options?.scope ?? current.scope ?? '.',
      debounceMs: options?.debounceMs ?? current.debounceMs,
    }
    this.saveConfig(updated)

    if (!this.watcher) {
      this.watcher = new RepositoryWatcher({
        projectRoot: this.projectRoot,
        scope: updated.scope,
        repoId: updated.repoId,
        worktreeId: updated.worktreeId,
        debounceMs: updated.debounceMs,
        transactionService: this.transactionService,
      })
      await this.watcher.start()
    }

    return this.getStatus()
  }

  public async disable(): Promise<WatcherStatus> {
    const current = this.loadConfig()
    const updated: SyncConfig = {
      ...current,
      enabled: false,
    }
    this.saveConfig(updated)

    if (this.watcher) {
      this.watcher.stop()
      this.watcher = undefined
    }

    return this.getStatus()
  }

  public async reconcile(options?: { force?: boolean }): Promise<{
    reconciled: boolean
    revision?: number
    fingerprint: string
  }> {
    let result: { reconciled: boolean; revision?: number; fingerprint: string }
    if (!this.watcher) {
      // Respect active cross-process watcher lock unless explicitly forced
      const lockPath = path.join(this.projectRoot, '.esc', 'sync', 'watcher.lock')
      if (!options?.force && fs.existsSync(lockPath)) {
        try {
          const lockData = JSON.parse(fs.readFileSync(lockPath, 'utf-8'))
          const isRecent = Date.now() - lockData.heartbeatAt < 30000
          if (isRecent && lockData.pid !== process.pid) {
            process.kill(lockData.pid, 0)
            return {
              reconciled: false,
              revision: lockData.lastCommittedRevision,
              fingerprint: lockData.sourceFingerprint ?? '',
            }
          }
        } catch {
          // Stale lock or dead pid; proceed with reconciliation
        }
      }

      const cfg = this.loadConfig()
      const tempWatcher = new RepositoryWatcher({
        projectRoot: this.projectRoot,
        scope: cfg.scope,
        repoId: cfg.repoId,
        worktreeId: cfg.worktreeId,
        transactionService: this.transactionService,
      })
      try {
        result = await tempWatcher.reconcile()
      } finally {
        tempWatcher.stop()
      }
    } else {
      result = await this.watcher.reconcile()
    }

    try {
      const state = {
        lastReconciledAt: new Date().toISOString(),
        lastCommittedRevision: result.revision,
        sourceFingerprint: result.fingerprint,
      }
      fs.writeFileSync(this.statePath, JSON.stringify(state, null, 2), 'utf-8')
    } catch {
      // Ignore state save error
    }

    return result
  }

  public getStatus(): WatcherStatus {
    const config = this.loadConfig()
    if (this.watcher) {
      const status = this.watcher.getStatus()
      return {
        ...status,
        enabled: config.enabled,
        mode: config.mode,
      }
    }

    // When watcher is not running in this process, read disk state
    const lockPath = path.join(this.projectRoot, '.esc', 'sync', 'watcher.lock')
    let isRunning = false
    let pid: number | undefined
    let lastReconciledAt: string | undefined
    let lastCommittedRevision: number | undefined
    let sourceFingerprint: string | undefined

    if (fs.existsSync(lockPath)) {
      try {
        const lockData = JSON.parse(fs.readFileSync(lockPath, 'utf-8'))
        const isRecent = Date.now() - lockData.heartbeatAt < 30000
        if (isRecent) {
          try {
            process.kill(lockData.pid, 0)
            isRunning = true
            pid = lockData.pid
            lastReconciledAt = lockData.lastReconciledAt
            lastCommittedRevision = lockData.lastCommittedRevision
            sourceFingerprint = lockData.sourceFingerprint
          } catch {
            isRunning = false
          }
        }
      } catch {
        isRunning = false
      }
    }

    if (!isRunning && fs.existsSync(this.statePath)) {
      try {
        const state = JSON.parse(fs.readFileSync(this.statePath, 'utf-8'))
        lastReconciledAt = state.lastReconciledAt
        if (state.lastCommittedRevision !== undefined) {
          lastCommittedRevision = state.lastCommittedRevision
        }
        if (state.sourceFingerprint) {
          sourceFingerprint = state.sourceFingerprint
        }
      } catch {
        // Ignore corrupt state
      }
    }

    return {
      enabled: config.enabled,
      running: isRunning,
      pid,
      mode: config.mode,
      scope: config.scope,
      repoId: config.repoId ?? 'repo-main',
      worktreeId: config.worktreeId ?? 'worktree-default',
      pendingCount: 0,
      lastReconciledAt,
      lastCommittedRevision,
      sourceFingerprint,
      eventsSeen: 0,
      eventsCoalesced: 0,
      eventsDropped: 0,
    }
  }

  public getWatcher(): RepositoryWatcher | undefined {
    return this.watcher
  }
}
