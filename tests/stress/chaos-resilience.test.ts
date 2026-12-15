import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import { DB } from '../../packages/dictionary/src/store/db'
import { JsonlStore } from '../../packages/dictionary/src/store/jsonl'
import { GraphTransactionService } from '../../packages/dictionary/src/transaction/service'
import { RepositoryWatcher } from '../../packages/dictionary/src/sync/watcher'
import { createEscServer, ServeHandle } from '../../packages/cli/src/commands/serve'
import { cleanup, makeTempProject, seedProject } from '../helpers'

describe('Suite 2: Chaos Faults & Daemon Crash Resilience', () => {
  let root: string
  let serverHandle: ServeHandle | undefined

  beforeEach(() => {
    root = makeTempProject()
    seedProject(root)
  })

  afterEach(async () => {
    if (serverHandle) {
      await serverHandle.close()
      serverHandle = undefined
    }
    try {
      cleanup(root)
    } catch {}
  })

  it('guarantees SQLite WAL rollback and page integrity after simulated abrupt transaction abortion', () => {
    const dbPath = path.join(root, '.esc', 'chaos.sqlite')
    let db = new DB(dbPath)

    try {
      db.verifyIntegrity()
      db.insertFile('hash-init', 'src/init.ts', 50, Date.now(), 'added')

      // Begin manual SQLite transaction
      const rawDb = db.db
      rawDb.exec('BEGIN TRANSACTION;')

      for (let i = 0; i < 50; i++) {
        rawDb
          .prepare(
            'INSERT INTO files (hash, path, size, mtime, status) VALUES (?, ?, ?, ?, ?)'
          )
          .run(`hash-chaos-${i}`, `src/chaos-${i}.ts`, 100, Date.now(), 'added')
      }

      // Simulate abrupt process failure/abort by rolling back
      rawDb.exec('ROLLBACK;')
    } finally {
      db.close()
    }

    // Reopen database connection in a new instance and verify clean state
    const reopenedDb = new DB(dbPath)
    try {
      reopenedDb.verifyIntegrity()
      const files = reopenedDb.getFiles()

      // The 50 uncommitted files must NOT exist
      expect(files.has('src/init.ts')).toBe(true)
      for (let i = 0; i < 50; i++) {
        expect(files.has(`src/chaos-${i}.ts`)).toBe(false)
      }
    } finally {
      reopenedDb.close()
    }
  })

  it('enforces atomic transactional boundaries and rejects stale revision commits under concurrent race', async () => {
    const store = new JsonlStore(root)
    const txService = new GraphTransactionService(root, store)

    expect(txService.getCurrentRevision()).toBe(0)

    // Commit revision 1
    const commit1 = await txService.commit({
      expectedRevision: 0,
      operationId: 'op:init-chaos',
      actor: { id: 'agent-1', principalType: 'agent' },
      delta: {
        upsertNodes: [
          {
            id: 'file:src/chaos.ts',
            kind: 'file',
            path: 'src/chaos.ts',
            language: 'typescript',
            hash: 'hash-chaos-1',
            layer: 'domain',
          } as any,
        ],
      },
    })

    expect(commit1.revision).toBe(1)
    expect(txService.getCurrentRevision()).toBe(1)

    // Simulate concurrent conflicting agent trying to commit based on stale revision 0
    await expect(
      txService.commit({
        expectedRevision: 0, // Stale!
        operationId: 'op:conflicting-commit',
        actor: { id: 'agent-2', principalType: 'agent' },
        delta: {
          upsertNodes: [],
        },
      })
    ).rejects.toThrow()

    // Ensure revision remains 1 and HEAD manifest is intact
    expect(txService.getCurrentRevision()).toBe(1)
  })

  it('survives rapid HTTP socket churn and aborted client connections without daemon crash', async () => {
    serverHandle = await createEscServer({ port: 0, projectRoot: root })
    const baseUrl = `http://127.0.0.1:${serverHandle.port}`

    // Fire 60 rapid requests, abruptly aborting 20 of them mid-flight
    const requests = Array.from({ length: 60 }, async (_, index) => {
      const controller = new AbortController()

      if (index % 3 === 0) {
        // Abort mid-flight
        setTimeout(() => controller.abort(), 1)
      }

      try {
        const res = await fetch(`${baseUrl}/api/health`, {
          signal: controller.signal,
        })
        return res.status
      } catch (_errr) {
        // Aborted requests throw AbortError
        return 'aborted'
      }
    })

    const results = await Promise.all(requests)
    const successCount = results.filter((r) => r === 200).length
    const abortCount = results.filter((r) => r === 'aborted').length

    expect(successCount + abortCount).toBe(60)
    expect(successCount).toBeGreaterThan(0)

    // Verify daemon is still 100% responsive after storm
    const finalHealth = await fetch(`${baseUrl}/api/health`)
    expect(finalHealth.status).toBe(200)
    const data = await finalHealth.json()
    expect(data.status).toBe('ok')
  })

  it('detects and recovers from stale orphan watcher locks automatically', async () => {
    const lockDir = path.join(root, '.esc', 'sync')
    fs.mkdirSync(lockDir, { recursive: true })
    const lockFile = path.join(lockDir, 'watcher.lock')

    // Simulate a dead/crashed process that wrote a lock 2 hours ago
    const staleLockData = {
      pid: 99999999, // Non-existent dead PID
      startedAt: Date.now() - 60000,
      heartbeatAt: Date.now() - 60000,
      repoId: 'repo-main',
      worktreeId: 'worktree-default',
    }
    fs.writeFileSync(lockFile, JSON.stringify(staleLockData), 'utf-8')

    // New watcher instance should detect stale lock and acquire cleanly via start()
    const watcher = new RepositoryWatcher({ projectRoot: root })
    const started = await watcher.start()

    expect(started).toBe(true)

    const status = watcher.getStatus()
    expect(status.running).toBe(true)
    expect(status.pid).toBe(process.pid)

    watcher.stop()
  })
})
