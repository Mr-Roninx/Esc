import * as fs from 'fs'
import * as path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ConcurrencyManager,
  DB,
  GraphTransactionService,
  JobManager,
  JsonlStore,
  RepositoryWatcher,
} from '@esc/dictionary'
import { cleanup, makeTempProject } from '../helpers'

let root: string
beforeEach(() => {
  root = makeTempProject()
})
afterEach(() => {
  vi.restoreAllMocks()
  cleanup(root)
})

describe('Interrupted commits', () => {
  const input = (expectedRevision: number, name: string) => ({
    expectedRevision,
    operationId: `op:${name}`,
    actor: { id: 'agent', principalType: 'agent' },
    delta: {
      upsertNodes: [
        { id: `config:${name}`, kind: 'config' as const, name, parsedDefault: '', sourceFile: 'a.ts', source: 'parsed' as const },
      ],
    },
  })
  const revisionDir = (n: number) => path.join(root, '.esc/revisions', String(n).padStart(12, '0'))

  async function commitThenCrash(point: 'before-store' | 'before-head') {
    const store = new JsonlStore(root)
    const service = new GraphTransactionService(root, store)
    await service.commit(input(0, 'ONE'))
    if (point === 'before-store') {
      vi.spyOn(store, 'upsertNodes').mockImplementation(() => {
        throw new Error('crash')
      })
      await expect(service.commit(input(1, 'TWO'))).rejects.toThrow('crash')
    } else {
      const head = fs.readFileSync(path.join(root, '.esc/HEAD'), 'utf-8')
      await service.commit(input(1, 'TWO'))
      fs.writeFileSync(path.join(root, '.esc/HEAD'), head)
    }
    expect(new GraphTransactionService(root).getCurrentRevision()).toBe(1)
  }

  it.each(['before-store', 'before-head'] as const)('finishes a commit stopped %s', async (point) => {
    await commitThenCrash(point)
    const service = new GraphTransactionService(root)
    expect(await service.recoverInterruptedCommit()).toBe(2)
    expect((await service.commit(input(2, 'THREE'))).revision).toBe(3)

    const store = new JsonlStore(root)
    expect(store.getNodes('config').map((n) => n.id)).toEqual(['config:ONE', 'config:THREE', 'config:TWO'])
    expect(store.getRevisions().map((r) => r.id)).toEqual(['rev-1', 'rev-2', 'rev-3'])
  })

  it('returns the original result when the interrupted operation is retried', async () => {
    await commitThenCrash('before-store')
    const service = new GraphTransactionService(root)
    expect((await service.commit(input(1, 'TWO'))).revision).toBe(2)
    expect(service.getCurrentRevision()).toBe(2)
  })

  it('sets a damaged revision aside and keeps its files', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await commitThenCrash('before-store')
    fs.appendFileSync(path.join(revisionDir(2), 'delta.jsonl'), 'damaged')
    const result = await new GraphTransactionService(root).commit(input(1, 'OTHER'))
    expect(result.revision).toBe(2)
    const aside = fs.readdirSync(path.join(root, '.esc/incomplete-revisions'))
    expect(aside).toHaveLength(1)
    expect(fs.readFileSync(path.join(root, '.esc/incomplete-revisions', aside[0], 'delta.jsonl'), 'utf-8')).toContain('damaged')
  })
})

describe('Watcher revisions', () => {
  const file = () => path.join(root, 'src/a.ts')
  const withWatcher = async <T>(run: (w: RepositoryWatcher) => Promise<T>) => {
    const watcher = new RepositoryWatcher({ projectRoot: root, reconcileIntervalMs: 0 })
    try {
      return await run(watcher)
    } finally {
      watcher.stop()
    }
  }
  beforeEach(() => {
    fs.mkdirSync(path.dirname(file()), { recursive: true })
    fs.writeFileSync(file(), 'export const a = 1\n')
  })

  it('commits a file reverted to earlier content', async () => {
    await withWatcher(async (w) => {
      const revisions = [(await w.reconcile()).revision]
      for (const content of ['export function b() { return 2 }\n', 'export const a = 1\n']) {
        fs.writeFileSync(file(), content)
        revisions.push((await w.reconcile()).revision)
      }
      expect(revisions).toEqual([1, 2, 3])
    })
  })

  it('restarts on an unchanged tree without an error or a new revision', async () => {
    const errors = vi.spyOn(console, 'error')
    await withWatcher((w) => w.reconcile())
    expect((await withWatcher((w) => w.reconcile())).revision).toBe(1)
    expect(errors).not.toHaveBeenCalled()
    fs.writeFileSync(file(), 'export const changed = 1\n')
    expect((await withWatcher((w) => w.reconcile())).revision).toBe(2)
  })
})

describe('Agent coordination', () => {
  it('gives a task to one agent, and again only after the claim ends', () => {
    const db = new DB(path.join(root, '.esc/jobs.sqlite'))
    try {
      const { tasks } = new JobManager(db, undefined, root).createJob('goal')
      const id = tasks[0].id
      expect(db.acquireClaim('c1', id, 'A')).toBe(true)
      expect(db.acquireClaim('c2', id, 'B')).toBe(false)
      db.releaseClaim('c1', false)
      expect(db.acquireClaim('c3', id, 'B', -1000)).toBe(true)
      expect(db.acquireClaim('c4', id, 'C')).toBe(true) // c3 had already expired
      db.releaseClaim('c4', true)
      expect(db.acquireClaim('c5', id, 'A')).toBe(false)
      expect(db.acquireClaim('c6', 'missing-task', 'A')).toBe(false)
    } finally {
      db.close()
    }
  })

  it('treats a folder and the files inside it as one lock', () => {
    const manager = new ConcurrencyManager(root)
    const acquire = (agentId: string, resourcePath: string, ttlSeconds?: number) =>
      manager.acquireLease({ agentId, sessionId: agentId, resourcePath, ttlSeconds })

    expect(acquire('A', 'src/auth').success).toBe(true)
    expect(acquire('B', 'src/auth/login.ts')).toMatchObject({ success: false, conflict: { agentId: 'A' } })
    expect(acquire('B', 'src').success).toBe(false)
    expect(acquire('B', '.').success).toBe(false)
    expect(acquire('B', 'src/auth-helper.ts').success).toBe(true)
    expect(acquire('A', 'src/auth/login.ts').success).toBe(true)
  })

  it('does not renew an expired folder lease over a newer lease inside it', () => {
    const manager = new ConcurrencyManager(root)
    const old = manager.acquireLease({ agentId: 'A', sessionId: 'A', resourcePath: 'src', ttlSeconds: 60 }).lease!
    const lockFile = path.join(root, '.esc/locks', `${old.id}.json`)
    const expired = JSON.stringify({ ...old, expiresAt: new Date(Date.now() - 1000).toISOString() })
    fs.writeFileSync(lockFile, expired)
    expect(manager.acquireLease({ agentId: 'B', sessionId: 'B', resourcePath: 'src/a.ts' }).success).toBe(true)
    fs.writeFileSync(lockFile, expired)
    const renewed = manager.renewLease({ agentId: 'A', resourcePath: 'src', fencingToken: old.fencingToken })
    expect(renewed).toMatchObject({ success: false, conflict: { agentId: 'B' } })
  })
})
