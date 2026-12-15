import * as fs from 'fs'
import { afterEach, describe, expect, it } from 'vitest'
import {
  canonicalJson,
  ConcurrencyManager,
  createFileCard,
  createParsedClaim,
  DB,
  GraphTransactionService,
  JsonlStore,
  MAX_PURPOSE_CHARS,
} from '../../packages/dictionary/src'
import { cleanup, dbPath, makeTempProject } from '../helpers'

describe('Phase 1 Storage, Transaction & Concurrency Hardening', () => {
  let root: string | undefined
  let db: DB | undefined

  afterEach(() => {
    db?.close()
    db = undefined
    if (root) cleanup(root)
    root = undefined
  })

  it('serializes -0 as "0" per RFC 8785 and exports runtime card helpers', () => {
    expect(canonicalJson(-0)).toBe('0')
    expect(canonicalJson({ n: -0 })).toBe('{"n":0}')
    expect(typeof createFileCard).toBe('function')
    expect(MAX_PURPOSE_CHARS).toBeGreaterThan(0)
  })

  it('serializes concurrent GraphTransactionService commits, preserves claims, and maintains SHA-256 hash chain', async () => {
    root = makeTempProject()
    const store = new JsonlStore(root)
    const tx = new GraphTransactionService(root, store)

    const c1 = await tx.commit({
      expectedRevision: 0,
      operationId: 'op-chain-1',
      actor: { id: 'agent-1', principalType: 'agent' },
      delta: {
        upsertClaims: [
          createParsedClaim({
            id: 'claim:test:1',
            subjectId: 'file:a.ts',
            predicate: 'verified',
            evidenceIds: ['ev:1'],
          }),
        ],
      },
    })

    // Fire two concurrent commits with expectedRevision=1; exactly one must commit rev 2 and one must fail REVISION_CONFLICT
    const [rA, rB] = await Promise.allSettled([
      tx.commit({
        expectedRevision: 1,
        operationId: 'op-race-a',
        actor: { id: 'agent-a', principalType: 'agent' },
        delta: {},
      }),
      tx.commit({
        expectedRevision: 1,
        operationId: 'op-race-b',
        actor: { id: 'agent-b', principalType: 'agent' },
        delta: {},
      }),
    ])

    const fulfilled = [rA, rB].filter((r) => r.status === 'fulfilled')
    const rejected = [rA, rB].filter((r) => r.status === 'rejected')
    expect(fulfilled).toHaveLength(1)
    expect(rejected).toHaveLength(1)

    const c2 = (fulfilled[0] as PromiseFulfilledResult<Awaited<ReturnType<typeof tx.commit>>>).value
    expect(c2.revision).toBe(2)

    const m2 = tx.getRevisionManifest(2)!
    expect(m2.previous_manifest_sha256).toBe(c1.manifestSha256)
    expect(store.getClaims()).toHaveLength(1)
    expect(store.getClaims()[0].id).toBe('claim:test:1')
  })

  it('isolates ConcurrencyManager lock IDs, session ownership, and directory boundaries', () => {
    root = makeTempProject()
    const mgr = new ConcurrencyManager(root)

    // src/a/b.ts and src/a_b.ts must not collide
    const l1 = mgr.acquireLease({ agentId: 'a1', sessionId: 's1', resourcePath: 'src/a/b.ts' })
    const l2 = mgr.acquireLease({ agentId: 'a2', sessionId: 's2', resourcePath: 'src/a_b.ts' })
    expect(l1.success).toBe(true)
    expect(l2.success).toBe(true)

    // Different session with same agentId cannot hijack active lease
    const hijack = mgr.acquireLease({ agentId: 'a1', sessionId: 's-evil', resourcePath: 'src/a/b.ts' })
    expect(hijack.success).toBe(false)

    // Locking src/auth must not conflict with src/auth-helper.ts
    mgr.acquireLease({ agentId: 'a1', sessionId: 's1', resourcePath: 'src/auth' })
    expect(mgr.checkConflicts('a2', ['src/auth-helper.ts'])).toHaveLength(0)
    expect(mgr.checkConflicts('a2', ['src/auth/login.ts'])).toHaveLength(1)
  })

  it('enables SQLite foreign keys and deduplicates FTS rows on card updates', () => {
    root = makeTempProject()
    db = new DB(dbPath(root))

    const fkRow = db.db.pragma('foreign_keys', { simple: true })
    expect(fkRow).toBe(1)

    db.insertCard('file:src/x.ts', 'file', 'x.ts', 'uniqueTokenAlpha', 'h1', 1.0)
    db.insertCard('file:src/x.ts', 'file', 'x.ts', 'uniqueTokenAlpha updated', 'h2', 1.0)

    const ftsRows = db.db
      .prepare("SELECT count(*) as c FROM fts_content WHERE file = 'file:src/x.ts'")
      .get() as { c: number }
    expect(ftsRows.c).toBe(1)
    expect(fs.existsSync(dbPath(root) + '.bak')).toBe(true)
  })
})
