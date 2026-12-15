import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import * as os from 'os'
import { ChangeJournal, RepositoryWatcher, SyncOrchestrator } from '../packages/dictionary/src/sync'




describe('Hybrid Live Sync Watcher & ChangeJournal (Section 10.5-10.11)', () => {
  let tmpDir: string

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'esc-sync-test-'))
    const escDir = path.join(tmpDir, '.esc')
    fs.mkdirSync(escDir, { recursive: true })
    fs.writeFileSync(path.join(escDir, 'config.json'), JSON.stringify({ databasePath: '.esc/db.sqlite' }))
  })

  afterEach(() => {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    } catch {
      // Ignore cleanup error on windows
    }
  })

  describe('ChangeJournal Coalescing & Recovery (§ 10.5, § 10.7)', () => {
    it('coalesces create followed by modify into single create with latest hash', () => {
      const journal = new ChangeJournal({
        projectRoot: tmpDir,
        debounceMs: 50,
      })

      const ev1 = journal.append({
        path: 'src/index.ts',
        type: 'create',
        fileHash: 'hash-v1',
      })
      expect(ev1.type).toBe('create')
      expect(ev1.status).toBe('pending')

      const ev2 = journal.append({
        path: 'src/index.ts',
        type: 'modify',
        fileHash: 'hash-v2',
      })

      // Same path coalesced: keeps type 'create' and adopts latest hash
      expect(ev2.type).toBe('create')
      expect(ev2.fileHash).toBe('hash-v2')
      expect(journal.getStats().coalesced).toBe(1)

      const pending = journal.flushAll()
      expect(pending.length).toBe(1)
      expect(pending[0].path).toBe('src/index.ts')
      expect(pending[0].fileHash).toBe('hash-v2')
      journal.close()
    })

    it('drops event when file is created and deleted within the debounce window', () => {
      const journal = new ChangeJournal({
        projectRoot: tmpDir,
        debounceMs: 50,
      })

      journal.append({
        path: 'tmp/scratch.txt',
        type: 'create',
        fileHash: 'temp-hash',
      })

      const evDel = journal.append({
        path: 'tmp/scratch.txt',
        type: 'delete',
      })

      expect(evDel.status).toBe('ignored')
      expect(journal.getStats().dropped).toBe(1)
      const pending = journal.flushAll()
      expect(pending.length).toBe(0)
      journal.close()
    })

    it('recovers pending state from journal.jsonl upon restart', () => {
      const journal1 = new ChangeJournal({
        projectRoot: tmpDir,
        debounceMs: 5000,
      })

      journal1.append({
        path: 'src/api.ts',
        type: 'create',
        fileHash: 'hash-api',
      })
      journal1.close()

      // Restart new journal instance
      const journal2 = new ChangeJournal({
        projectRoot: tmpDir,
        debounceMs: 5000,
      })

      const pending = journal2.getPending()
      expect(pending.length).toBe(1)
      expect(pending[0].path).toBe('src/api.ts')
      expect(pending[0].fileHash).toBe('hash-api')
      journal2.close()
    })
  })

  describe('RepositoryWatcher Filtering & Determinism (§ 10.6, § 10.10)', () => {
    it('correctly ignores internal, build, and secret files', () => {
      const watcher = new RepositoryWatcher({ projectRoot: tmpDir })

      expect(watcher.shouldIgnore('.esc/HEAD')).toBe(true)
      expect(watcher.shouldIgnore('.git/config')).toBe(true)
      expect(watcher.shouldIgnore('node_modules/pkg/index.js')).toBe(true)
      expect(watcher.shouldIgnore('dist/bundle.js')).toBe(true)
      expect(watcher.shouldIgnore('.env')).toBe(true)
      expect(watcher.shouldIgnore('.env.local')).toBe(true)
      expect(watcher.shouldIgnore('.DS_Store')).toBe(true)
      expect(watcher.shouldIgnore('src/app.ts.tmp')).toBe(true)
      expect(watcher.shouldIgnore('src/app.ts~')).toBe(true)

      expect(watcher.shouldIgnore('src/index.ts')).toBe(false)
      expect(watcher.shouldIgnore('packages/core/src/model.ts')).toBe(false)
      watcher.stop()
    })

    it('produces deterministic source fingerprint across runs', () => {
      const srcDir = path.join(tmpDir, 'src')
      fs.mkdirSync(srcDir, { recursive: true })
      fs.writeFileSync(path.join(srcDir, 'a.ts'), 'export const a = 1;\n')
      fs.writeFileSync(path.join(srcDir, 'b.ts'), 'export const b = 2;\n')

      const watcher1 = new RepositoryWatcher({ projectRoot: tmpDir })
      const fp1 = watcher1.calculateSourceFingerprint()

      const watcher2 = new RepositoryWatcher({ projectRoot: tmpDir })
      const fp2 = watcher2.calculateSourceFingerprint()

      expect(fp1.fingerprint).toBe(fp2.fingerprint)
      expect(fp1.fileMap.size).toBe(2)
      expect(fp1.fileMap.get('src/a.ts')).toBeDefined()
      expect(fp1.fileMap.get('src/b.ts')).toBeDefined()
      watcher1.stop()
      watcher2.stop()
    })

    it('manages watcher process lease and recovers stale locks (§ 10.10)', async () => {
      const syncDir = path.join(tmpDir, '.esc', 'sync')
      fs.mkdirSync(syncDir, { recursive: true })
      const lockPath = path.join(syncDir, 'watcher.lock')
      // Simulate stale lock from dead process
      fs.writeFileSync(
        lockPath,
        JSON.stringify({
          pid: 99999999, // non-existent PID
          startedAt: Date.now() - 60000,
          heartbeatAt: Date.now() - 60000,
          repoId: 'repo-main',
          worktreeId: 'worktree-default',
        })
      )

      const watcher = new RepositoryWatcher({ projectRoot: tmpDir })
      const started = await watcher.start()
      expect(started).toBe(true)

      const status = watcher.getStatus()
      expect(status.running).toBe(true)
      expect(status.pid).toBe(process.pid)
      watcher.stop()
    })
  })

  describe('SyncOrchestrator Lifecycle (§ 10.5, Appendix H.1)', () => {
    it('enables, reconciles, reports status, and disables cleanly', async () => {
      const srcDir = path.join(tmpDir, 'src')
      fs.mkdirSync(srcDir, { recursive: true })
      fs.writeFileSync(path.join(srcDir, 'server.ts'), 'export function runServer() { return true; }\n')

      const orchestrator = new SyncOrchestrator({ projectRoot: tmpDir })

      const initialStatus = orchestrator.getStatus()
      expect(initialStatus.enabled).toBe(false)
      expect(initialStatus.running).toBe(false)

      // esc watch enable
      const enabledStatus = await orchestrator.enable({ scope: '.' })
      expect(enabledStatus.enabled).toBe(true)
      expect(enabledStatus.running).toBe(true)
      expect(enabledStatus.lastCommittedRevision).toBeDefined()

      // esc watch reconcile
      const reconcileResult = await orchestrator.reconcile()
      expect(reconcileResult.fingerprint).toBeDefined()

      // esc watch disable
      const disabledStatus = await orchestrator.disable()
      expect(disabledStatus.enabled).toBe(false)
      expect(disabledStatus.running).toBe(false)
    })
  })
})
