import * as fs from 'fs'
import * as path from 'path'
import * as crypto from 'crypto'
import { withFileLock } from '../core/file-lock'
import { NodeKind, Node, FileCard, EdgeKind, Edge, ClaimRecord, validateCard, createStaticEvidence } from '../model'

export interface Revision {
  id: string
  gitCommit: string
  timestamp: string
  changedNodeCount: number
}

export interface ChangeRecord {
  revisionId: string
  nodeId: string
  action: 'added' | 'modified' | 'removed'
  kind: NodeKind | EdgeKind
}

export interface StoreStats {
  totalNodes: number
  totalEdges: number
  filesIndexed: number
  lastRevision: string | null
}

const SCHEMA_VERSION = 4

const GRAPH_FILES = [
  'projects.jsonl',
  'modules.jsonl',
  'files.jsonl',
  'symbols.jsonl',
  'routes.jsonl',
  'datastores.jsonl',
  'externals.jsonl',
  'configs.jsonl',
  'owners.jsonl',
  'flows.jsonl',
  'usecases.jsonl',
  'tests.jsonl',
  'rules.jsonl',
  'observations.jsonl',
  'claims.jsonl',
  'nodes.jsonl',
  'edges.jsonl',
] as const

type GraphFileName = (typeof GRAPH_FILES)[number]

/** The same order as localeCompare, and much faster on large files. */
const byId = new Intl.Collator()

function renameSyncWithRetry(src: string, dest: string): void {
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      fs.renameSync(src, dest)
      return
    } catch (err: any) {
      if ((err?.code === 'EPERM' || err?.code === 'EBUSY') && attempt < 4) {
        const until = Date.now() + 10 * (attempt + 1)
        while (Date.now() < until) { /* backoff */ }
        continue
      }
      throw err
    }
  }
}

export class JsonlStore {
  private readonly root: string
  private readonly graphDir: string
  private readonly revisionsPath: string
  private readonly changesPath: string
  private readonly damaged = new Set<string>()
  private readonly fileCache = new Map<string, { version: string; records: unknown[] }>()

  constructor(root: string) {
    this.root = root
    this.graphDir = path.join(root, '.esc', 'graph')
    this.revisionsPath = path.join(root, '.esc', 'history', 'revisions.jsonl')
    this.changesPath = path.join(root, '.esc', 'history', 'changes.jsonl')
    this.ensureDirectories()
    this.writeProjectJson()
  }

  private ensureDirectories(): void {
    const dirs = [
      this.graphDir,
      path.join(this.root, '.esc', 'tasks'),
      path.join(this.root, '.esc', 'decisions'),
      path.join(this.root, '.esc', 'history'),
      path.join(this.root, '.esc', 'views'),
      path.join(this.root, '.esc', 'cache'),
    ]
    for (const dir of dirs) {
      fs.mkdirSync(dir, { recursive: true })
    }
    for (const file of GRAPH_FILES) {
      const filePath = path.join(this.graphDir, file)
      if (!fs.existsSync(filePath)) {
        fs.writeFileSync(filePath, '', 'utf-8')
      }
    }
    if (!fs.existsSync(this.revisionsPath)) {
      fs.writeFileSync(this.revisionsPath, '', 'utf-8')
    }
    if (!fs.existsSync(this.changesPath)) {
      fs.writeFileSync(this.changesPath, '', 'utf-8')
    }
  }

  private writeProjectJson(): void {
    const projectJsonPath = path.join(this.root, '.esc', 'project.json')
    if (!fs.existsSync(projectJsonPath)) {
      const project = {
        schemaVersion: SCHEMA_VERSION,
        name: path.basename(this.root),
        languages: [],
        entryPoints: [],
        escVersion: '0.0.1',
        createdAt: new Date().toISOString(),
      }
      fs.writeFileSync(projectJsonPath, JSON.stringify(project, null, 2), 'utf-8')
    }
  }

  /** Every write replaces the file, so its id changes even when the time and size do not. */
  private fileVersion(filePath: string): string {
    const stat = fs.statSync(filePath, { bigint: true })
    return `${stat.ino}:${stat.mtimeNs}:${stat.size}`
  }

  /**
   * Serializes read-change-write cycles between processes, so agents saving at the same moment
   * keep each other's records. Not reentrant: call it only from methods that don't call each other.
   */
  private withWriteLock(fn: () => void): void {
    withFileLock(path.join(this.root, '.esc', 'cache', 'graph.lock'), fn, {
      waitMs: 15_000,
      staleMs: 30_000,
    })
  }

  private readJsonl<T>(filePath: string): T[] {
    if (!fs.existsSync(filePath)) return []
    let version: string
    try {
      version = this.fileVersion(filePath)
    } catch {
      return []
    }
    const cached = this.fileCache.get(filePath)
    if (cached && cached.version === version) {
      return [...cached.records] as T[]
    }

    const content = fs.readFileSync(filePath, 'utf-8')
    const results: T[] = []
    for (const rawLine of content.split('\n')) {
      const line = rawLine.trim()
      if (!line) continue
      try {
        results.push(JSON.parse(line) as T)
      } catch {
        // The rest of the file is still good. Reading the code again brings back what was lost
        this.damaged.add(filePath)
      }
    }
    this.fileCache.set(filePath, { version, records: results })
    return [...results]
  }

  private writeJsonl<T>(filePath: string, records: T[]): void {
    const sorted = [...records].sort((a, b) => {
      const aId = (a as { id?: string }).id ?? `${(a as any).from ?? ''}->${(a as any).to ?? ''}->${(a as any).kind ?? ''}`
      const bId = (b as { id?: string }).id ?? `${(b as any).from ?? ''}->${(b as any).to ?? ''}->${(b as any).kind ?? ''}`
      return byId.compare(aId, bId)
    })
    const lines = sorted.map((r) => JSON.stringify(r))
    const payload = lines.join('\n') + (lines.length > 0 ? '\n' : '')
    const tmpPath = `${filePath}.${crypto.randomUUID()}.tmp`
    try {
      fs.writeFileSync(tmpPath, payload, 'utf-8')
      renameSyncWithRetry(tmpPath, filePath)
      try {
        this.fileCache.set(filePath, { version: this.fileVersion(filePath), records: sorted })
      } catch {
        this.fileCache.delete(filePath)
      }
    } finally {
      if (fs.existsSync(tmpPath)) {
        try {
          fs.unlinkSync(tmpPath)
        } catch {}
      }
    }
  }

  /** True when part of the map could not be read. */
  isDamaged(): boolean {
    this.getNodes()
    this.getEdges()
    return this.damaged.size > 0
  }

  /** Leaves out the lines that cannot be read, so they are not found again on the next run. */
  dropDamagedLines(): void {
    if (!this.isDamaged()) return
    this.withWriteLock(() => {
      for (const filePath of this.damaged) {
        this.fileCache.delete(filePath)
        this.writeJsonl(filePath, this.readJsonl(filePath))
      }
      this.damaged.clear()
    })
  }

  private appendJsonl<T>(filePath: string, record: T): void {
    const line = JSON.stringify(record) + '\n'
    fs.appendFileSync(filePath, line, 'utf-8')
    this.fileCache.delete(filePath)
  }

  // ---- Node read/write ----

  getNodes<T extends Node = Node>(kind?: NodeKind): T[] {
    const nodes: Node[] = []
    for (const file of GRAPH_FILES) {
      if (file === 'edges.jsonl' || file === 'claims.jsonl') continue
      if (kind) {
        const targetFile = this.kindToFileName(kind)
        if (targetFile && file !== targetFile) continue
      }
      const filePath = path.join(this.graphDir, file)
      const records = this.readJsonl<Node>(filePath)
      if (kind) {
        nodes.push(...records.filter((n) => n.kind === kind))
      } else {
        nodes.push(...records)
      }
    }
    return nodes as T[]
  }

  getNode<T extends Node = Node>(id: string): T | undefined {
    const kind = id.split(':')[0] as NodeKind
    const fileName = this.kindToFileName(kind)
    if (!fileName) return undefined
    const records = this.readJsonl<Node>(path.join(this.graphDir, fileName))
    return records.find((n) => n.id === id) as T | undefined
  }

  upsertNode(node: Node): void {
    this.withWriteLock(() => {
      const fileName = this.kindToFileName(node.kind)
      if (!fileName) throw new Error(`Unknown node kind: ${node.kind}`)
      const filePath = path.join(this.graphDir, fileName)
      const records = this.readJsonl<Node>(filePath)
      const idx = records.findIndex((n) => n.id === node.id)
      if (idx >= 0) {
        records[idx] = node
      } else {
        records.push(node)
      }
      this.writeJsonl(filePath, records)
    })
  }

  upsertNodes(nodes: Node[]): void {
    this.withWriteLock(() => {
      const byFile = new Map<string, Node[]>()
      for (const node of nodes) {
        const fileName = this.kindToFileName(node.kind)
        if (!fileName) throw new Error(`Unknown node kind: ${node.kind}`)
        const filePath = path.join(this.graphDir, fileName)
        const bucket = byFile.get(filePath) ?? []
        bucket.push(node)
        byFile.set(filePath, bucket)
      }
      for (const [filePath, batch] of byFile) {
        const records = this.readJsonl<Node>(filePath)
        const indexById = new Map(records.map((r, i) => [r.id, i]))
        for (const node of batch) {
          const idx = indexById.get(node.id)
          if (idx !== undefined) {
            records[idx] = node
          } else {
            indexById.set(node.id, records.length)
            records.push(node)
          }
        }
        this.writeJsonl(filePath, records)
      }
    })
  }

  deleteNodes(ids: string[]): void {
    if (ids.length === 0) return
    this.withWriteLock(() => {
      const idSet = new Set(ids)
      const filesToScan = new Set<string>()
      for (const id of ids) {
        const kind = id.split(':')[0] as NodeKind
        const fileName = this.kindToFileName(kind)
        if (fileName) filesToScan.add(path.join(this.graphDir, fileName))
      }
      // Also scan general nodes.jsonl in case custom/legacy IDs reside there
      filesToScan.add(path.join(this.graphDir, 'nodes.jsonl'))
      for (const filePath of filesToScan) {
        const records = this.readJsonl<Node>(filePath)
        const filtered = records.filter((n) => !idSet.has(n.id))
        if (filtered.length !== records.length) {
          this.writeJsonl(filePath, filtered)
        }
      }
    })
  }

  deleteNode(id: string): void {
    this.deleteNodes([id])
  }

  // ---- Edge read/write ----

  private ensureEdgeDefaults(edge: Edge): Edge {
    if (!edge.evidence || edge.evidence.length === 0) {
      const fileRef = edge.from.startsWith('file:')
        ? edge.from.replace(/^file:/, '')
        : edge.from.startsWith('symbol:')
        ? edge.from.replace(/^symbol:/, '').split('#')[0]
        : edge.from
      const parser = fileRef.endsWith('.py')
        ? 'python'
        : fileRef.endsWith('.prisma')
          ? 'prisma'
          : fileRef.endsWith('.java')
            ? 'java'
            : fileRef.endsWith('.kt') || fileRef.endsWith('.kts')
              ? 'kotlin'
              : fileRef.endsWith('.dart')
                ? 'dart'
                : fileRef.endsWith('.go')
                  ? 'go'
                  : 'typescript'
      edge.evidence = [
        createStaticEvidence({
          file: fileRef,
          method: 'ast',
          parser,
        }),
      ]
    }
    if (!edge.verification) {
      edge.verification = 'source_verified'
    }
    return edge
  }

  getEdges(kind?: EdgeKind): Edge[] {
    const edges = this.readJsonl<Edge>(path.join(this.graphDir, 'edges.jsonl'))
    if (kind) return edges.filter((e) => e.kind === kind)
    return edges
  }

  getEdge(from: string, to: string, kind: EdgeKind): Edge | undefined {
    const edges = this.readJsonl<Edge>(path.join(this.graphDir, 'edges.jsonl'))
    return edges.find((e) => e.from === from && e.to === to && e.kind === kind)
  }

  upsertEdge(edge: Edge): void {
    this.upsertEdges([edge])
  }

  upsertEdges(incoming: Edge[]): void {
    if (incoming.length === 0) return
    this.withWriteLock(() => {
      const filePath = path.join(this.graphDir, 'edges.jsonl')
      const edges = this.readJsonl<Edge>(filePath)
      const indexMap = new Map(edges.map((e, i) => [`${e.from}\0${e.to}\0${e.kind}`, i]))
      for (const rawEdge of incoming) {
        const edge = this.ensureEdgeDefaults({ ...rawEdge })
        const key = `${edge.from}\0${edge.to}\0${edge.kind}`
        const idx = indexMap.get(key)
        if (idx !== undefined) {
          edges[idx] = edge
        } else {
          indexMap.set(key, edges.length)
          edges.push(edge)
        }
      }
      this.writeJsonl(filePath, edges)
    })
  }

  deleteEdges(keys: Array<{ from: string; to: string; kind: EdgeKind }>): void {
    if (keys.length === 0) return
    this.withWriteLock(() => {
      const filePath = path.join(this.graphDir, 'edges.jsonl')
      const edges = this.readJsonl<Edge>(filePath)
      const keySet = new Set(keys.map((k) => `${k.from}\0${k.to}\0${k.kind}`))
      const filtered = edges.filter((e) => !keySet.has(`${e.from}\0${e.to}\0${e.kind}`))
      if (filtered.length !== edges.length) {
        this.writeJsonl(filePath, filtered)
      }
    })
  }

  deleteEdge(from: string, to: string, kind: EdgeKind): void {
    this.deleteEdges([{ from, to, kind }])
  }

  // ---- Claim read/write ----

  getClaims(): ClaimRecord[] {
    return this.readJsonl<ClaimRecord>(path.join(this.graphDir, 'claims.jsonl'))
  }

  upsertClaim(claim: ClaimRecord): void {
    this.upsertClaims([claim])
  }

  upsertClaims(incoming: ClaimRecord[]): void {
    if (incoming.length === 0) return
    this.withWriteLock(() => {
      const filePath = path.join(this.graphDir, 'claims.jsonl')
      const claims = this.readJsonl<ClaimRecord>(filePath)
      const idxMap = new Map(claims.map((c, i) => [c.id, i]))
      for (const claim of incoming) {
        const idx = idxMap.get(claim.id)
        if (idx !== undefined) {
          claims[idx] = claim
        } else {
          idxMap.set(claim.id, claims.length)
          claims.push(claim)
        }
      }
      this.writeJsonl(filePath, claims)
    })
  }

  deleteClaims(ids: string[]): void {
    if (ids.length === 0) return
    this.withWriteLock(() => {
      const filePath = path.join(this.graphDir, 'claims.jsonl')
      const claims = this.readJsonl<ClaimRecord>(filePath)
      const idSet = new Set(ids)
      const filtered = claims.filter((c) => !idSet.has(c.id))
      if (filtered.length !== claims.length) {
        this.writeJsonl(filePath, filtered)
      }
    })
  }

  deleteClaim(id: string): void {
    this.deleteClaims([id])
  }

  // ---- File cards ----

  getFileCard(id: string): FileCard | undefined {
    const records = this.readJsonl<FileCard & { kind: NodeKind }>(path.join(this.graphDir, 'files.jsonl'))
    return records.find((r) => r.id === id && r.kind === 'file') as FileCard | undefined
  }

  upsertFileCard(card: FileCard): void {
    this.withWriteLock(() => {
      const errors = validateCard(card)
      if (errors.length > 0) {
        throw new Error(`Card validation failed: ${errors.join(', ')}`)
      }
      const filePath = path.join(this.graphDir, 'files.jsonl')
      const records = this.readJsonl<FileCard & { kind: NodeKind }>(filePath)
      const node: Node = {
        kind: 'file',
        id: card.id,
        path: card.id.replace(/^file:/, ''),
        language: card.language,
        hash: card.hash,
        size: 0,
        purpose: { text: card.purpose.text || card.purpose.value || '', source: card.purpose.source },
        exports: card.exports.map((e) => ({
          name: e.name,
          kind: e.kind,
          signature: e.signature,
          source: e.source,
        })),
        imports: card.imports,
        importedBy: card.importedBy,
        reads: card.reads,
        writes: card.writes,
        usecases: card.usecases,
        invariants: card.invariants,
        changeRisk: card.changeRisk,
        lastAnalyzed: card.lastAnalyzed,
        source: 'parsed',
      }
      const idx = records.findIndex((r) => r.id === card.id)
      if (idx >= 0) {
        records[idx] = node as any
      } else {
        records.push(node as any)
      }
      this.writeJsonl(filePath, records)
    })
  }

  // ---- Revisions and changes ----

  getRevisions(): Revision[] {
    return this.readJsonl<Revision>(this.revisionsPath)
  }

  appendRevision(revision: Revision): void {
    this.appendJsonl(this.revisionsPath, revision)
  }

  appendChange(change: ChangeRecord): void {
    this.appendJsonl(this.changesPath, change)
  }

  appendChanges(changes: ChangeRecord[]): void {
    if (changes.length === 0) return
    const payload = changes.map((c) => JSON.stringify(c)).join('\n') + '\n'
    fs.appendFileSync(this.changesPath, payload, 'utf-8')
    this.fileCache.delete(this.changesPath)
  }

  getChangesSince(revisionId: string): ChangeRecord[] {
    const changes = this.readJsonl<ChangeRecord>(this.changesPath)
    const revisions = this.getRevisions()
    const startIdx = revisions.findIndex((r) => r.id === revisionId)
    if (startIdx < 0) return changes
    return changes.filter((c) => {
      const revIdx = revisions.findIndex((r) => r.id === c.revisionId)
      return revIdx > startIdx
    })
  }

  // ---- Stats ----

  getStats(): StoreStats {
    const nodes = this.getNodes()
    const edges = this.getEdges()
    const files = nodes.filter((n) => n.kind === 'file')
    const revisions = this.getRevisions()
    return {
      totalNodes: nodes.length,
      totalEdges: edges.length,
      filesIndexed: files.length,
      lastRevision: revisions.length > 0 ? revisions[revisions.length - 1].id : null,
    }
  }

  // ---- Helpers ----

  private kindToFileName(kind: NodeKind): GraphFileName | null {
    const map: Partial<Record<NodeKind, GraphFileName>> = {
      project: 'projects.jsonl',
      module: 'modules.jsonl',
      file: 'files.jsonl',
      symbol: 'symbols.jsonl',
      route: 'routes.jsonl',
      datastore: 'datastores.jsonl',
      external: 'externals.jsonl',
      config: 'configs.jsonl',
      owner: 'owners.jsonl',
      flow: 'flows.jsonl',
      usecase: 'usecases.jsonl',
      test: 'tests.jsonl',
      rule: 'rules.jsonl',
      observation: 'observations.jsonl',
    }
    return map[kind] ?? 'nodes.jsonl'
  }
}

export { SCHEMA_VERSION }
