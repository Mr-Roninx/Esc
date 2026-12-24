import * as fs from 'fs'
import * as path from 'path'
import * as crypto from 'crypto'
import { isAbandoned, lockOwner } from '../core/file-lock'
import { JsonlStore } from '../store/jsonl'
import { DB } from '../store/db'
import { Node } from '../model/node-types'
import { Edge } from '../model/edge-types'
import { ClaimRecord } from '../model/claim'
import { ErrorTaxonomy } from '../core/errorTaxonomy'
import { canonicalDigest } from './canonical-json'

export interface CommitDelta {
  upsertNodes?: Node[]
  deleteNodeIds?: string[]
  upsertEdges?: Edge[]
  deleteEdgeIds?: string[]
  upsertClaims?: ClaimRecord[]
  deleteClaimIds?: string[]
}

export interface CommitInput {
  expectedRevision: number
  operationId: string
  actor: { id: string; principalType: string }
  delta: CommitDelta
  events?: Record<string, unknown>[]
  sourceCommit?: string
  scope?: string
  /** The delta was just read from this store, so there is nothing to write back to it. */
  alreadyStored?: boolean
}

export interface RevisionManifest {
  schema_version: '1.3.0'
  revision: number
  parent_revision: number
  repo_id: string
  source_commit: string | null
  scope: string
  created_at: string
  operation_id: string
  record_files: {
    path: string
    sha256: string
    records: number
  }[]
  previous_manifest_sha256: string | null
  integrity_algorithm: 'sha256'
  /** Digest of the committed operation, so an interrupted commit can restore its receipt. */
  payload_sha256?: string
}

export interface CommitResult {
  status: 'committed'
  revision: number
  manifestSha256: string
  manifestPath: string
  changedNodes: number
  changedEdges: number
  projectionStatus: 'healthy' | 'degraded'
  warnings?: string[]
}

/** How many full map copies stay in .esc/revisions. */
export const KEPT_REVISIONS = 20

export class GraphTransactionService {
  private static readonly commitQueues = new Map<string, Promise<unknown>>()
  private readonly projectRoot: string
  private readonly escDir: string
  private readonly revisionsDir: string
  private readonly tmpDir: string
  private readonly operationsDir: string
  private readonly headFile: string
  private readonly commitLockFile: string
  private readonly store: JsonlStore
  private readonly db?: DB

  constructor(projectRoot: string = process.cwd(), store?: JsonlStore, db?: DB) {
    this.projectRoot = path.resolve(projectRoot)
    this.escDir = path.join(this.projectRoot, '.esc')
    this.revisionsDir = path.join(this.escDir, 'revisions')
    this.tmpDir = path.join(this.escDir, 'tmp')
    this.operationsDir = path.join(this.escDir, 'operations')
    this.headFile = path.join(this.escDir, 'HEAD')
    this.commitLockFile = path.join(this.escDir, 'commit.lock')

    fs.mkdirSync(this.escDir, { recursive: true })
    fs.mkdirSync(this.revisionsDir, { recursive: true })
    fs.mkdirSync(this.tmpDir, { recursive: true })
    fs.mkdirSync(this.operationsDir, { recursive: true })

    this.store = store ?? new JsonlStore(this.projectRoot)
    this.db = db
  }

  private async withCommitLock<T>(fn: () => Promise<T>): Promise<T> {
    const prev = GraphTransactionService.commitQueues.get(this.escDir) ?? Promise.resolve()
    let release!: () => void
    const next = new Promise<void>((res) => {
      release = res
    })
    GraphTransactionService.commitQueues.set(this.escDir, next)
    await prev

    const deadline = Date.now() + 10_000
    let lockAcquired = false
    try {
      while (Date.now() < deadline) {
        try {
          const fd = fs.openSync(this.commitLockFile, 'wx')
          fs.writeSync(fd, lockOwner())
          fs.closeSync(fd)
          lockAcquired = true
          break
        } catch (err: any) {
          if (err?.code === 'EEXIST') {
            try {
              const st = fs.statSync(this.commitLockFile)
              if (Date.now() - st.mtimeMs > 15_000 || isAbandoned(this.commitLockFile)) {
                fs.unlinkSync(this.commitLockFile)
                continue
              }
            } catch {}
            await new Promise((r) => setTimeout(r, 10))
            continue
          }
          throw err
        }
      }
      if (!lockAcquired) {
        throw ErrorTaxonomy.store('Timed out acquiring commit lock (.esc/commit.lock)')
      }
      return await fn()
    } finally {
      if (lockAcquired) {
        try {
          fs.unlinkSync(this.commitLockFile)
        } catch {}
      }
      release()
    }
  }

  public getCurrentRevision(): number {
    if (!fs.existsSync(this.headFile)) {
      return 0
    }
    try {
      const headRef = fs.readFileSync(this.headFile, 'utf-8').trim()
      const manifestPath = path.join(this.escDir, headRef)
      if (fs.existsSync(manifestPath)) {
        const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8')) as RevisionManifest
        return manifest.revision
      }
      // Fallback: extract number from path (e.g. revisions/000000000005/manifest.json)
      const match = headRef.match(/revisions\/0*(\d+)\//)
      return match ? parseInt(match[1], 10) : 0
    } catch {
      return 0
    }
  }

  public getHeadRevision(): { revision: number; manifest: RevisionManifest | null } {
    const revision = this.getCurrentRevision()
    const manifest = this.getHeadManifest()
    return { revision, manifest }
  }

  public getHeadManifest(): RevisionManifest | null {
    if (!fs.existsSync(this.headFile)) return null
    try {
      const headRef = fs.readFileSync(this.headFile, 'utf-8').trim()
      const manifestPath = path.join(this.escDir, headRef)
      if (fs.existsSync(manifestPath)) {
        return JSON.parse(fs.readFileSync(manifestPath, 'utf-8')) as RevisionManifest
      }
      return null
    } catch {
      return null
    }
  }

  public getRevisionManifest(revisionNumber: number): RevisionManifest | null {
    const padded = String(revisionNumber).padStart(12, '0')
    const manifestPath = path.join(this.revisionsDir, padded, 'manifest.json')
    if (!fs.existsSync(manifestPath)) return null
    try {
      return JSON.parse(fs.readFileSync(manifestPath, 'utf-8')) as RevisionManifest
    } catch {
      return null
    }
  }

  private safeOperationName(operationId: string): string {
    return operationId.replace(/[^a-zA-Z0-9_-]/g, '_')
  }

  private operationReceiptPath(operationId: string): string {
    return path.join(this.operationsDir, `${this.safeOperationName(operationId)}.json`)
  }

  /**
   * Applies a revision already durable in revisions/ to the store, then points HEAD at it.
   * Every step can be repeated, so recovery runs the same code after an interrupted commit.
   */
  private publishRevision(
    manifest: RevisionManifest,
    manifestSha256: string,
    delta: CommitDelta,
    payloadHash: string | undefined,
    alreadyStored = false
  ): CommitResult {
    // Update JsonlStore (nodes, edges, claims, revision) BEFORE swapping HEAD
    if (!alreadyStored) this.applyToStore(delta)

    const changedNodes = (delta.upsertNodes?.length ?? 0) + (delta.deleteNodeIds?.length ?? 0)
    const changedEdges = (delta.upsertEdges?.length ?? 0) + (delta.deleteEdgeIds?.length ?? 0)
    const revisionId = `rev-${manifest.revision}`
    const alreadyRecorded = this.store
      .getRevisions()
      .some((r) => r.id === revisionId && r.timestamp === manifest.created_at)
    if (!alreadyRecorded) {
      this.store.appendRevision({
        id: revisionId,
        gitCommit: manifest.source_commit ?? 'local',
        timestamp: manifest.created_at,
        changedNodeCount: changedNodes + changedEdges,
      })
    }

    // Update SQLite projection metadata with parameterized query
    let projectionStatus: 'healthy' | 'degraded' = 'healthy'
    if (this.db) {
      try {
        this.db.db
          .prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('projection_revision', ?)")
          .run(String(manifest.revision))
      } catch {
        projectionStatus = 'degraded'
      }
    }

    const relativeManifest = `revisions/${String(manifest.revision).padStart(12, '0')}/manifest.json`
    const result: CommitResult = {
      status: 'committed',
      revision: manifest.revision,
      manifestSha256,
      manifestPath: relativeManifest,
      changedNodes,
      changedEdges,
      projectionStatus,
    }

    // Persist operation receipt atomically before HEAD swap
    if (payloadHash) {
      const receiptPath = this.operationReceiptPath(manifest.operation_id)
      const opTmp = `${receiptPath}.${crypto.randomUUID()}.tmp`
      fs.writeFileSync(opTmp, JSON.stringify({ payloadHash, result }, null, 2), 'utf-8')
      fs.renameSync(opTmp, receiptPath)
    }

    // Atomic update of .esc/HEAD pointer (final linearization point)
    const headTmp = path.join(this.escDir, `HEAD.${crypto.randomUUID()}.tmp`)
    fs.writeFileSync(headTmp, relativeManifest, 'utf-8')
    fs.renameSync(headTmp, this.headFile)
    this.pruneOldRevisions(manifest.revision)

    return result
  }

  private applyToStore(delta: CommitDelta): void {
    if (delta.upsertNodes?.length) this.store.upsertNodes(delta.upsertNodes)
    if (delta.deleteNodeIds?.length) this.store.deleteNodes(delta.deleteNodeIds)
    if (delta.upsertEdges?.length) this.store.upsertEdges(delta.upsertEdges)
    if (delta.deleteEdgeIds?.length) {
      const toDelete: Array<{ from: string; to: string; kind: any }> = []
      for (const id of delta.deleteEdgeIds) {
        const [from, to, kind] = id.split('->')
        if (from && to && kind) toDelete.push({ from, to, kind })
      }
      this.store.deleteEdges(toDelete)
    }
    if (delta.upsertClaims?.length) this.store.upsertClaims(delta.upsertClaims)
    if (delta.deleteClaimIds?.length) this.store.deleteClaims(delta.deleteClaimIds)
  }

  /** Deletes map copies older than the newest KEPT_REVISIONS. Must run under the commit lock. */
  private pruneOldRevisions(headRevision: number): void {
    for (const name of fs.readdirSync(this.revisionsDir)) {
      if (!/^\d{12}$/.test(name) || Number(name) > headRevision - KEPT_REVISIONS) continue
      try {
        fs.rmSync(path.join(this.revisionsDir, name), { recursive: true, maxRetries: 3 })
      } catch (err) {
        // The commit itself succeeded; the next one tries again
        console.error(`[esc] Could not remove old map copy ${name}: ${(err as Error).message}`)
      }
    }
  }

  /** Reads an unpublished revision back, or returns null if it is not a complete child of HEAD. */
  private readUnpublishedRevision(
    revisionDir: string,
    revision: number
  ): { manifest: RevisionManifest; manifestSha256: string; delta: CommitDelta } | null {
    const sha = (content: string) => crypto.createHash('sha256').update(content, 'utf-8').digest('hex')
    try {
      const manifestRaw = fs.readFileSync(path.join(revisionDir, 'manifest.json'), 'utf-8')
      const manifest = JSON.parse(manifestRaw) as RevisionManifest
      const headPath = fs.existsSync(this.headFile)
        ? path.join(this.escDir, fs.readFileSync(this.headFile, 'utf-8').trim())
        : null
      const headSha = headPath && fs.existsSync(headPath) ? sha(fs.readFileSync(headPath, 'utf-8')) : null
      if (
        manifest.revision !== revision ||
        manifest.parent_revision !== revision - 1 ||
        manifest.previous_manifest_sha256 !== headSha
      ) {
        return null
      }

      const contents = new Map<string, string>()
      for (const name of ['delta.jsonl', 'events.jsonl']) {
        const content = fs.readFileSync(path.join(revisionDir, name), 'utf-8')
        if (manifest.record_files.find((r) => r.path === name)?.sha256 !== sha(content)) return null
        contents.set(name, content)
      }

      const delta: Required<CommitDelta> = {
        upsertNodes: [],
        deleteNodeIds: [],
        upsertEdges: [],
        deleteEdgeIds: [],
        upsertClaims: [],
        deleteClaimIds: [],
      }
      for (const line of contents.get('delta.jsonl')!.split('\n')) {
        if (!line) continue
        const entry = JSON.parse(line)
        switch (entry.action) {
          case 'upsert_node': delta.upsertNodes.push(entry.record); break
          case 'delete_node': delta.deleteNodeIds.push(entry.id); break
          case 'upsert_edge': delta.upsertEdges.push(entry.record); break
          case 'delete_edge': delta.deleteEdgeIds.push(entry.id); break
          case 'upsert_claim': delta.upsertClaims.push(entry.record); break
          case 'delete_claim': delta.deleteClaimIds.push(entry.id); break
          default: return null
        }
      }
      return { manifest, manifestSha256: sha(manifestRaw), delta }
    } catch {
      return null
    }
  }

  /**
   * If a commit stopped after its revision was saved but before HEAD moved, finishes it.
   * Must run under the commit lock. An incomplete revision is set aside, never deleted.
   */
  private finishInterruptedCommit(): void {
    const revision = this.getCurrentRevision() + 1
    const padded = String(revision).padStart(12, '0')
    const revisionDir = path.join(this.revisionsDir, padded)
    if (!fs.existsSync(revisionDir)) return

    const saved = this.readUnpublishedRevision(revisionDir, revision)
    if (saved) {
      this.publishRevision(saved.manifest, saved.manifestSha256, saved.delta, saved.manifest.payload_sha256)
      return
    }
    const asideDir = path.join(this.escDir, 'incomplete-revisions')
    fs.mkdirSync(asideDir, { recursive: true })
    const aside = path.join(asideDir, `${padded}-${crypto.randomUUID()}`)
    fs.renameSync(revisionDir, aside)
    console.error(`[esc] Revision ${revision} was incomplete and has been moved to ${aside}`)
  }

  /**
   * Finishes any interrupted commit and returns the current revision. Call it before computing a
   * delta, so the delta and its expected revision both include the recovered commit.
   */
  public async recoverInterruptedCommit(): Promise<number> {
    return this.withCommitLock(async () => {
      this.finishInterruptedCommit()
      return this.getCurrentRevision()
    })
  }

  public async commit(input: CommitInput): Promise<CommitResult> {
    return this.withCommitLock(async () => {
      this.finishInterruptedCommit()
      const currentRevision = this.getCurrentRevision()

      // 1. Operation idempotency check (must precede revision check so retries return identical cached result)
      const payloadHash = canonicalDigest({
        delta: input.delta,
        events: input.events ?? [],
        sourceCommit: input.sourceCommit ?? null,
        scope: input.scope ?? 'main',
      })

      const safeOpName = this.safeOperationName(input.operationId)
      const opFilePath = this.operationReceiptPath(input.operationId)
      if (fs.existsSync(opFilePath)) {
        let opRecord: any
        try {
          opRecord = JSON.parse(fs.readFileSync(opFilePath, 'utf-8'))
        } catch {
          throw ErrorTaxonomy.store(`Corrupted idempotency receipt for operation '${input.operationId}'`)
        }
        if (opRecord.payloadHash === payloadHash) {
          return opRecord.result as CommitResult
        }
        throw ErrorTaxonomy.idempotencyMismatch(input.operationId)
      }

      // 2. Expected revision check
      if (input.expectedRevision !== currentRevision) {
        const conflicting: string[] = []
        if (input.delta.upsertNodes) {
          conflicting.push(...input.delta.upsertNodes.map((n) => n.id))
        }
        throw ErrorTaxonomy.revisionConflict(input.expectedRevision, currentRevision, conflicting)
      }

      const nextRevision = currentRevision + 1
      const paddedRev = String(nextRevision).padStart(12, '0')
      const stageDir = path.join(this.tmpDir, `${safeOpName}_${crypto.randomBytes(4).toString('hex')}`)
      fs.mkdirSync(stageDir, { recursive: true })

      try {
        // 3. Write delta.jsonl
        const deltaLines: string[] = []

        if (input.delta.upsertNodes) {
          for (const n of input.delta.upsertNodes) {
            deltaLines.push(JSON.stringify({ action: 'upsert_node', record: n }))
          }
        }
        if (input.delta.deleteNodeIds) {
          for (const id of input.delta.deleteNodeIds) {
            deltaLines.push(JSON.stringify({ action: 'delete_node', id }))
          }
        }
        if (input.delta.upsertEdges) {
          for (const e of input.delta.upsertEdges) {
            deltaLines.push(JSON.stringify({ action: 'upsert_edge', record: e }))
          }
        }
        if (input.delta.deleteEdgeIds) {
          for (const id of input.delta.deleteEdgeIds) {
            deltaLines.push(JSON.stringify({ action: 'delete_edge', id }))
          }
        }
        if (input.delta.upsertClaims) {
          for (const c of input.delta.upsertClaims) {
            deltaLines.push(JSON.stringify({ action: 'upsert_claim', record: c }))
          }
        }
        if (input.delta.deleteClaimIds) {
          for (const id of input.delta.deleteClaimIds) {
            deltaLines.push(JSON.stringify({ action: 'delete_claim', id }))
          }
        }

        const deltaPath = path.join(stageDir, 'delta.jsonl')
        const deltaContent = deltaLines.length > 0 ? deltaLines.join('\n') + '\n' : ''
        fs.writeFileSync(deltaPath, deltaContent, 'utf-8')
        const deltaSha = crypto.createHash('sha256').update(deltaContent, 'utf-8').digest('hex')

        // 4. Write events.jsonl
        const eventLines: string[] = []
        if (input.events) {
          for (const ev of input.events) {
            eventLines.push(JSON.stringify(ev))
          }
        }
        const eventsPath = path.join(stageDir, 'events.jsonl')
        const eventsContent = eventLines.length > 0 ? eventLines.join('\n') + '\n' : ''
        fs.writeFileSync(eventsPath, eventsContent, 'utf-8')
        const eventsSha = crypto.createHash('sha256').update(eventsContent, 'utf-8').digest('hex')

        // 5. Compute parent manifest sha from exact raw manifest bytes
        let parentManifestSha: string | null = null
        if (fs.existsSync(this.headFile)) {
          try {
            const headRef = fs.readFileSync(this.headFile, 'utf-8').trim()
            const parentManifestPath = path.join(this.escDir, headRef)
            if (fs.existsSync(parentManifestPath)) {
              const parentRaw = fs.readFileSync(parentManifestPath, 'utf-8')
              parentManifestSha = crypto.createHash('sha256').update(parentRaw, 'utf-8').digest('hex')
            }
          } catch {}
        }

        // 6. Write manifest.json
        const manifest: RevisionManifest = {
          schema_version: '1.3.0',
          revision: nextRevision,
          parent_revision: currentRevision,
          repo_id: 'repo-main',
          source_commit: input.sourceCommit ?? null,
          scope: input.scope ?? 'main',
          created_at: new Date().toISOString(),
          operation_id: input.operationId,
          record_files: [
            { path: 'delta.jsonl', sha256: deltaSha, records: deltaLines.length },
            { path: 'events.jsonl', sha256: eventsSha, records: eventLines.length },
          ],
          previous_manifest_sha256: parentManifestSha,
          integrity_algorithm: 'sha256',
          payload_sha256: payloadHash,
        }

        const manifestContent = JSON.stringify(manifest, null, 2)
        fs.writeFileSync(path.join(stageDir, 'manifest.json'), manifestContent, 'utf-8')
        const manifestSha256 = crypto.createHash('sha256').update(manifestContent, 'utf-8').digest('hex')

        // 7. Move staged revision into revisions directory (never overwrite existing revision)
        const targetRevDir = path.join(this.revisionsDir, paddedRev)
        if (fs.existsSync(targetRevDir)) {
          throw ErrorTaxonomy.revisionConflict(input.expectedRevision, nextRevision, [])
        }
        fs.renameSync(stageDir, targetRevDir)

        // 8-11. Apply the durable revision and publish HEAD
        const result = this.publishRevision(manifest, manifestSha256, input.delta, payloadHash, input.alreadyStored)

        return result
      } finally {
        if (fs.existsSync(stageDir)) {
          try {
            fs.rmSync(stageDir, { recursive: true, force: true })
          } catch {}
        }
      }
    })
  }
}
