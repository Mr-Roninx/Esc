import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import * as os from 'os'
import {
  GraphTransactionService,
  JsonlStore,
  canonicalJson,
  canonicalDigest,
  EscError,
} from '../packages/dictionary/src'

describe('GraphTransactionService & Durable Core (v1.3 § 7, § 8)', () => {
  let tmpDir: string
  let store: JsonlStore
  let txService: GraphTransactionService

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'esc-tx-test-'))
    fs.mkdirSync(path.join(tmpDir, '.esc'), { recursive: true })
    store = new JsonlStore(tmpDir)
    txService = new GraphTransactionService(tmpDir, store)
  })

  afterEach(() => {
    if (fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it('serializes canonical JSON deterministically per RFC 8785', () => {
    const objA = { b: 2, a: 1, c: { z: 26, y: 25 } }
    const objB = { c: { y: 25, z: 26 }, a: 1, b: 2 }

    const jsonA = canonicalJson(objA)
    const jsonB = canonicalJson(objB)

    expect(jsonA).toBe('{"a":1,"b":2,"c":{"y":25,"z":26}}')
    expect(jsonA).toBe(jsonB)

    const digestA = canonicalDigest(objA)
    const digestB = canonicalDigest(objB)
    expect(digestA).toBe(digestB)
  })

  it('stages and commits atomic revision, publishing HEAD and manifest', async () => {
    expect(txService.getCurrentRevision()).toBe(0)

    const commit1 = await txService.commit({
      expectedRevision: 0,
      operationId: 'op:init-commit',
      actor: { id: 'agent-1', principalType: 'agent' },
      delta: {
        upsertNodes: [
          {
            id: 'file:src/auth.ts',
            kind: 'file',
            path: 'src/auth.ts',
            language: 'typescript',
            hash: 'hash-auth-1',
            size: 100,
            purpose: { text: 'Authentication handler', source: 'parsed' },
            exports: [],
            imports: [],
            importedBy: [],
            reads: [],
            writes: [],
            usecases: [],
            invariants: [],
            changeRisk: 'LOW',
            lastAnalyzed: '2026-11-23T00:00:00Z',
            source: 'parsed',
          },
        ],
      },
      events: [{ eventType: 'init', timestamp: new Date().toISOString() }],
    })

    expect(commit1.status).toBe('committed')
    expect(commit1.revision).toBe(1)
    expect(txService.getCurrentRevision()).toBe(1)

    // Verify .esc/HEAD points to revision 1 manifest
    const headContent = fs.readFileSync(path.join(tmpDir, '.esc', 'HEAD'), 'utf-8').trim()
    expect(headContent).toBe('revisions/000000000001/manifest.json')

    // Verify manifest contents
    const manifest = txService.getHeadManifest()
    expect(manifest).toBeDefined()
    expect(manifest?.revision).toBe(1)
    expect(manifest?.parent_revision).toBe(0)
    expect(manifest?.record_files).toHaveLength(2)

    // Staging temp folder must be cleaned up
    const tmpContents = fs.readdirSync(path.join(tmpDir, '.esc', 'tmp'))
    expect(tmpContents).toHaveLength(0)
  })

  it('rejects stale expected_revision with REVISION_CONFLICT', async () => {
    // Make first commit
    await txService.commit({
      expectedRevision: 0,
      operationId: 'op:first',
      actor: { id: 'agent-1', principalType: 'agent' },
      delta: {},
    })

    expect(txService.getCurrentRevision()).toBe(1)

    // Another writer with stale expected revision 0
    await expect(
      txService.commit({
        expectedRevision: 0,
        operationId: 'op:second-stale',
        actor: { id: 'agent-2', principalType: 'agent' },
        delta: {},
      })
    ).rejects.toThrowError(EscError)

    try {
      await txService.commit({
        expectedRevision: 0,
        operationId: 'op:second-stale',
        actor: { id: 'agent-2', principalType: 'agent' },
        delta: {},
      })
    } catch (err: any) {
      expect(err.code).toBe('REVISION_CONFLICT')
      expect(err.retryable).toBe(true)
      expect(err.details?.expected_revision).toBe(0)
      expect(err.details?.current_revision).toBe(1)
    }
  })

  it('enforces idempotency: same payload returns cached result, different payload throws IDEMPOTENCY_MISMATCH', async () => {
    const input = {
      expectedRevision: 0,
      operationId: 'op:idempotent-test',
      actor: { id: 'agent-1', principalType: 'agent' },
      delta: {
        upsertNodes: [
          {
            id: 'config:PORT',
            kind: 'config' as const,
            name: 'PORT',
            parsedDefault: '3000',
            sourceFile: '.env',
            source: 'parsed' as const,
          },
        ],
      },
    }

    const res1 = await txService.commit(input)
    expect(res1.revision).toBe(1)

    // Resend exactly the same operation: returns identical cached result without advancing revision
    const res2 = await txService.commit(input)
    expect(res2.revision).toBe(1)
    expect(res2.manifestSha256).toBe(res1.manifestSha256)
    expect(txService.getCurrentRevision()).toBe(1)

    // Reusing the same operation_id with a different payload throws IDEMPOTENCY_MISMATCH
    const conflictingInput = {
      ...input,
      delta: {
        upsertNodes: [
          {
            id: 'config:DATABASE_URL',
            kind: 'config' as const,
            name: 'DATABASE_URL',
            parsedDefault: '',
            sourceFile: '.env',
            source: 'parsed' as const,
          },
        ],
      },
    }

    await expect(txService.commit(conflictingInput)).rejects.toThrowError(EscError)
    try {
      await txService.commit(conflictingInput)
    } catch (err: any) {
      expect(err.code).toBe('IDEMPOTENCY_MISMATCH')
      expect(err.retryable).toBe(false)
    }
  })
})
