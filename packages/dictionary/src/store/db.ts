import * as fs from 'fs'
import * as path from 'path'
import * as crypto from 'crypto'
import DatabaseConstructor, { type Database, type Statement } from 'better-sqlite3'
import { migrations } from '../schema'

/** Files, then code, then the rest. Lookups take the first match, so the order must not depend on when a row was written. */
const NODE_ORDER = "ORDER BY type = 'file' DESC, type = 'service' DESC, id"

export class DB {
  public db: Database
  private readonly dbPath: string
  private readonly stmtCache = new Map<string, Statement>()

  constructor(dbPath: string = '.esc/database.sqlite') {
    this.dbPath = dbPath
    this.ensureDirectory()
    this.db = new DatabaseConstructor(this.dbPath, { readonly: false })
    try {
      this.db.pragma('journal_mode = WAL')
      this.db.pragma('foreign_keys = ON')
      this.db.pragma('busy_timeout = 5000')
      this.applyMigrations()
      if (!this.isBackupCurrent()) this.backup()
    } catch (err) {
      try {
        this.db.close()
      } catch {}
      throw err
    }
  }

  private stmt(sql: string): Statement {
    let cached = this.stmtCache.get(sql)
    if (!cached) {
      cached = this.db.prepare(sql)
      this.stmtCache.set(sql, cached)
    }
    return cached
  }

  private ensureDirectory() {
    const dir = path.dirname(this.dbPath)
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true })
    }
  }

  /** True when nothing was written since the last backup, so reads don't copy the database again. */
  private isBackupCurrent(): boolean {
    try {
      const wal = `${this.dbPath}-wal`
      if (fs.existsSync(wal) && fs.statSync(wal).size > 0) return false
      const source = fs.statSync(this.dbPath)
      const copy = fs.statSync(`${this.dbPath}.bak`)
      return copy.size === source.size && copy.mtimeMs >= source.mtimeMs
    } catch {
      return false // No backup yet
    }
  }

  public backup(): void {
    const backupPath = this.dbPath + '.bak'
    const tmpBackup = `${backupPath}.${crypto.randomUUID()}.tmp`
    try {
      if (this.db) {
        try {
          const check = this.db.prepare('PRAGMA quick_check').get() as { quick_check?: string }
          if (check?.quick_check && check.quick_check !== 'ok') {
            return
          }
          this.db.pragma('wal_checkpoint(TRUNCATE)')
        } catch {
          return
        }
      }
      if (fs.existsSync(this.dbPath)) {
        const stat = fs.statSync(this.dbPath)
        if (stat.size >= 16) {
          const fd = fs.openSync(this.dbPath, 'r')
          const header = Buffer.alloc(16)
          fs.readSync(fd, header, 0, 16, 0)
          fs.closeSync(fd)
          // Only backup if the file has a valid SQLite header
          if (header.toString('utf8').startsWith('SQLite format 3')) {
            fs.copyFileSync(this.dbPath, tmpBackup)
            fs.renameSync(tmpBackup, backupPath)
          }
        }
      }
    } catch {
      // No existing DB or error reading, no backup needed
    } finally {
      if (fs.existsSync(tmpBackup)) {
        try {
          fs.unlinkSync(tmpBackup)
        } catch {}
      }
    }
  }

  private applyMigrations() {
    // Ensure meta table exists before checking checksums
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `)

    for (const migration of migrations) {
      const row = this.db
        .prepare('SELECT value FROM meta WHERE key = ?')
        .get(`migration:${migration.name}`) as { value: string } | undefined

      if (row && row.value === migration.checksum) {
        continue // Already applied
      }

      migration.up(this.db)
      this.db
        .prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)')
        .run(`migration:${migration.name}`, migration.checksum)
    }
  }

  verifyIntegrity(): void {
    const result = this.db.prepare('PRAGMA integrity_check').get() as { integrity_check?: string }
    if (result && result.integrity_check && result.integrity_check !== 'ok') {
      throw new Error(`Database integrity check failed: ${result.integrity_check}`)
    }
  }

  // File operations
  insertFile(hash: string, filePath: string, size?: number, mtime?: number, status: string = 'unchanged'): void {
    this.stmt('INSERT OR REPLACE INTO files (hash, path, size, mtime, status) VALUES (?, ?, ?, ?, ?)')
      .run(hash, filePath, size ?? 0, mtime ?? Date.now(), status)
  }

  updateFileStatus(filePath: string, status: string): void {
    this.stmt('UPDATE files SET status = ? WHERE path = ?').run(status, filePath)
  }

  deleteFile(filePath: string): void {
    this.stmt('DELETE FROM files WHERE path = ?').run(filePath)
    this.stmt('DELETE FROM symbols WHERE file = ?').run(filePath)
    this.stmt('DELETE FROM routes WHERE file = ?').run(filePath)
    this.stmt('DELETE FROM models WHERE file = ?').run(filePath)
    this.stmt('DELETE FROM env_vars WHERE file = ?').run(filePath)
    this.stmt('DELETE FROM auth_signals WHERE file = ?').run(filePath)
    this.stmt('DELETE FROM tests WHERE file = ?').run(filePath)
    this.stmt('DELETE FROM edges WHERE from_file = ? OR to_file = ?').run(filePath, filePath)
    this.clearFile3DArtifacts(filePath)
  }

  clearFile3DArtifacts(filePath: string): void {
    this.stmt(
      'DELETE FROM graph_edges_3d WHERE from_id IN (SELECT id FROM graph_nodes_3d WHERE file = ?) OR to_id IN (SELECT id FROM graph_nodes_3d WHERE file = ?)'
    ).run(filePath, filePath)
    this.stmt('DELETE FROM graph_nodes_3d WHERE file = ?').run(filePath)
    this.stmt('DELETE FROM flow_definitions WHERE file = ?').run(filePath)
  }

  getFiles(): Map<string, { hash: string; status: string; size?: number }> {
    const rows = this.db.prepare('SELECT path, hash, status, size FROM files').all() as any[]
    return new Map(rows.map((r) => [r.path, { hash: r.hash, status: r.status, size: r.size }]))
  }

  // Symbol operations
  insertSymbol(
    file: string,
    name: string,
    kind: string,
    signature: string = '',
    startLine: number = 0,
    endLine: number = 0,
    hash: string = ''
  ): void {
    this.db
      .prepare(
        'INSERT INTO symbols (file, name, kind, signature, start_line, end_line, hash) VALUES (?, ?, ?, ?, ?, ?, ?)'
      )
      .run(file, name, kind, signature, startLine, endLine, hash)
  }

  clearSymbolsForFile(file: string): void {
    this.db.prepare('DELETE FROM symbols WHERE file = ?').run(file)
  }

  getSymbols(filterName?: string): any[] {
    if (filterName) {
      return this.db
        .prepare('SELECT * FROM symbols WHERE name LIKE ?')
        .all(`%${filterName}%`)
    }
    return this.db.prepare('SELECT * FROM symbols ORDER BY file, name, id').all()
  }

  // Route operations
  insertRoute(
    method: string,
    routePath: string,
    file: string,
    handler: string = 'unknown',
    auth: string = 'unknown',
    line: number = 0
  ): void {
    this.db
      .prepare(
        'INSERT INTO routes (method, path, file, handler, auth, line) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run(method, routePath, file, handler, auth, line)
  }

  clearRoutesForFile(file: string): void {
    this.db.prepare('DELETE FROM routes WHERE file = ?').run(file)
  }

  getRoutes(): any[] {
    return this.db.prepare('SELECT * FROM routes ORDER BY method, path, id').all()
  }

  // Model operations
  insertModel(
    name: string,
    file: string,
    tables: string = '[]',
    columns: string = '[]',
    tenantKey: string | null = null
  ): void {
    this.db
      .prepare(
        'INSERT INTO models (name, file, tables, columns, tenant_key) VALUES (?, ?, ?, ?, ?)'
      )
      .run(name, file, tables, columns, tenantKey)
  }

  clearModelsForFile(file: string): void {
    this.db.prepare('DELETE FROM models WHERE file = ?').run(file)
  }

  getModels(): any[] {
    return this.db.prepare('SELECT * FROM models ORDER BY name, id').all()
  }

  // Env var operations
  upsertEnvVar(name: string, file?: string, usage?: string, line: number = 0): void {
    this.db
      .prepare(
        'INSERT OR REPLACE INTO env_vars (name, file, usage, line) VALUES (?, ?, ?, ?)'
      )
      .run(name, file ?? '', usage ?? 'code', line)
  }

  getEnvVars(): any[] {
    return this.db.prepare('SELECT * FROM env_vars').all()
  }

  // Auth signals
  insertAuthSignal(
    type: string,
    name: string,
    file: string,
    line: number = 0,
    authLevel: string = 'unknown'
  ): void {
    this.db
      .prepare(
        'INSERT INTO auth_signals (type, name, file, line, auth_level) VALUES (?, ?, ?, ?, ?)'
      )
      .run(type, name, file, line, authLevel)
  }

  clearAuthSignalsForFile(file: string): void {
    this.db.prepare('DELETE FROM auth_signals WHERE file = ?').run(file)
  }

  getAuthSignals(): any[] {
    return this.db.prepare('SELECT * FROM auth_signals ORDER BY file, line, id').all()
  }

  // Edge operations
  insertEdge(fromFile: string, toFile: string, kind: string): void {
    this.db
      .prepare('INSERT INTO edges (from_file, to_file, kind) VALUES (?, ?, ?)')
      .run(fromFile, toFile, kind)
  }

  insertEdgeWithEvidence(fromFile: string, toFile: string, kind: string, evidence: any[] = [], confidence: number = 1.0): void {
    try {
      this.db
        .prepare('INSERT INTO edges (from_file, to_file, kind, evidence, confidence) VALUES (?, ?, ?, ?, ?)')
        .run(fromFile, toFile, kind, JSON.stringify(evidence), confidence)
    } catch {
      this.insertEdge(fromFile, toFile, kind)
    }
  }

  clearEdgesForFile(file: string): void {
    this.db.prepare('DELETE FROM edges WHERE from_file = ?').run(file)
  }

  getEdges(): any[] {
    return this.db.prepare('SELECT * FROM edges').all()
  }

  // Test operations
  insertTest(test: {
    id: string
    file: string
    framework: string
    suiteName?: string
    testName: string
    status?: string
    targetSymbols?: string[]
    targetRoutes?: string[]
    durationMs?: number
  }): void {
    this.db
      .prepare(
        'INSERT OR REPLACE INTO tests (id, file, framework, suite_name, test_name, status, target_symbols, target_routes, duration_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .run(
        test.id,
        test.file,
        test.framework,
        test.suiteName ?? null,
        test.testName,
        test.status ?? 'discovered',
        JSON.stringify(test.targetSymbols ?? []),
        JSON.stringify(test.targetRoutes ?? []),
        test.durationMs ?? null
      )
  }

  getTests(file?: string): any[] {
    if (file) {
      return this.db.prepare('SELECT * FROM tests WHERE file = ?').all(file)
    }
    return this.db.prepare('SELECT * FROM tests').all()
  }

  // Architecture Rule operations
  insertArchitectureRule(rule: {
    id: string
    ruleId: string
    severity: string
    title: string
    description?: string
    patternType: string
    spec?: Record<string, any>
    exceptions?: any[]
  }): void {
    this.db
      .prepare(
        'INSERT OR REPLACE INTO architecture_rules (id, rule_id, severity, title, description, pattern_type, spec, exceptions) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .run(
        rule.id,
        rule.ruleId,
        rule.severity,
        rule.title,
        rule.description ?? '',
        rule.patternType,
        JSON.stringify(rule.spec ?? {}),
        JSON.stringify(rule.exceptions ?? [])
      )
  }

  getArchitectureRules(): any[] {
    return this.db.prepare('SELECT * FROM architecture_rules').all()
  }

  // Runtime Observation operations
  insertRuntimeObservation(obs: {
    id: string
    traceId: string
    caller: string
    callee: string
    latencyMs?: number
    statusCode?: number
    errorRate?: number
    observedAt: string
    environment: string
  }): void {
    this.db
      .prepare(
        'INSERT OR REPLACE INTO runtime_observations (id, trace_id, caller, callee, latency_ms, status_code, error_rate, observed_at, environment) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .run(
        obs.id,
        obs.traceId,
        obs.caller,
        obs.callee,
        obs.latencyMs ?? null,
        obs.statusCode ?? null,
        obs.errorRate ?? null,
        obs.observedAt,
        obs.environment
      )
  }

  getRuntimeObservations(callerOrCallee?: string): any[] {
    if (callerOrCallee) {
      return this.db
        .prepare('SELECT * FROM runtime_observations WHERE caller = ? OR callee = ?')
        .all(callerOrCallee, callerOrCallee)
    }
    return this.db.prepare('SELECT * FROM runtime_observations').all()
  }

  // Card operations
  insertCard(
    id: string,
    type: string,
    title: string,
    content: string,
    hash: string,
    confidence: number = 1.0
  ): void {
    this.stmt(
      'INSERT OR REPLACE INTO cards (id, type, title, content, hash, last_generated, confidence) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(id, type, title, content, hash, Date.now(), confidence)

    // Replace existing FTS entry to prevent unbounded duplicate rows
    this.stmt('DELETE FROM fts_content WHERE file = ? AND type = ?').run(id, type)
    this.stmt('INSERT INTO fts_content (title, content, file, type) VALUES (?, ?, ?, ?)').run(
      title,
      content,
      id,
      type
    )
  }

  getCards(type?: string): any[] {
    if (type) {
      return this.db.prepare('SELECT * FROM cards WHERE type = ?').all(type)
    }
    return this.db.prepare('SELECT * FROM cards').all()
  }

  searchFts(query: string): any[] {
    try {
      const stopWords = new Set(['the', 'and', 'for', 'with', 'from', 'into', 'this', 'that', 'add', 'fix', 'update', 'check'])
      const rawTerms = (query.match(/[a-zA-Z0-9_]+/g) ?? []).map((t) => t.toLowerCase())
      const keywords = [...new Set(rawTerms.filter((t) => t.length > 2 && !stopWords.has(t)))]
      const effectiveTerms = keywords.length > 0 ? keywords : [...new Set(rawTerms.filter((t) => t.length > 0))]
      if (effectiveTerms.length === 0) return []
      const matchExpr = effectiveTerms.map((t) => `"${t}"`).join(' OR ')
      return this.db
        .prepare('SELECT title, content, file, type FROM fts_content WHERE fts_content MATCH ? ORDER BY bm25(fts_content) LIMIT 10')
        .all(matchExpr)
    } catch {
      return []
    }
  }

  // Multi-Agent Jobs and Claims
  createJob(id: string, goal: string): void {
    const now = Date.now()
    this.db
      .prepare('INSERT INTO jobs (id, goal, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
      .run(id, goal, 'active', now, now)
  }

  createJobTask(
    id: string,
    jobId: string,
    title: string,
    role: string = 'builder',
    dependsOn: string[] = [],
    filesToTouch: string[] = []
  ): void {
    this.db
      .prepare(
        'INSERT INTO job_tasks (id, job_id, title, role, depends_on, files_to_touch, status) VALUES (?, ?, ?, ?, ?, ?, ?)'
      )
      .run(id, jobId, title, role, JSON.stringify(dependsOn), JSON.stringify(filesToTouch), 'pending')
  }

  getJobs(): any[] {
    return this.db.prepare('SELECT * FROM jobs ORDER BY created_at DESC').all()
  }

  getJobTasks(jobId: string): any[] {
    return this.db.prepare('SELECT * FROM job_tasks WHERE job_id = ?').all(jobId)
  }

  getActiveClaims(): any[] {
    const now = Date.now()
    return this.db
      .prepare('SELECT * FROM claims WHERE expires_at > ?')
      .all(now)
  }

  acquireClaim(
    claimId: string,
    taskId: string,
    agentId: string,
    ttlMs: number = 300000,
    lockedFiles: string[] = []
  ): boolean {
    const tx = this.db.transaction(() => {
      const now = Date.now()
      const expiresAt = now + ttlMs

      // Checked inside the transaction: another process may have claimed it since the caller looked
      const task = this.stmt('SELECT status, claim_id FROM job_tasks WHERE id = ?').get(taskId) as
        | { status: string; claim_id: string | null }
        | undefined
      if (!task) return false
      if (task.status !== 'pending') {
        const holder = task.claim_id
          ? this.stmt('SELECT id FROM claims WHERE id = ? AND expires_at > ?').get(task.claim_id, now)
          : undefined
        if (task.status !== 'in_progress' || holder) return false
        this.stmt('DELETE FROM claims WHERE id = ?').run(task.claim_id)
      }

      const activeClaims = this.stmt('SELECT * FROM claims WHERE expires_at > ?').all(now) as any[]
      for (const claim of activeClaims) {
        const files = JSON.parse(claim.locked_files || '[]') as string[]
        const hasConflict = lockedFiles.some((f) => files.includes(f))
        if (hasConflict) {
          return false // Conflict detected
        }
      }

      this.stmt(
        'INSERT INTO claims (id, task_id, agent_id, leased_at, expires_at, locked_files) VALUES (?, ?, ?, ?, ?, ?)'
      ).run(claimId, taskId, agentId, now, expiresAt, JSON.stringify(lockedFiles))

      this.stmt('UPDATE job_tasks SET status = ?, claim_id = ? WHERE id = ?').run(
        'in_progress',
        claimId,
        taskId
      )
      return true
    })

    return tx.immediate()
  }

  releaseClaim(claimId: string, completed: boolean = true): void {
    const tx = this.db.transaction(() => {
      const claim = this.db.prepare('SELECT * FROM claims WHERE id = ?').get(claimId) as any
      if (claim) {
        const newStatus = completed ? 'completed' : 'pending'
        this.db
          .prepare('UPDATE job_tasks SET status = ?, claim_id = NULL WHERE id = ?')
          .run(newStatus, claim.task_id)
        this.db.prepare('DELETE FROM claims WHERE id = ?').run(claimId)

        if (completed) {
          const taskRow = this.db
            .prepare('SELECT job_id FROM job_tasks WHERE id = ?')
            .get(claim.task_id) as { job_id: string } | undefined
          if (taskRow) {
            const remaining = this.db
              .prepare("SELECT COUNT(*) as cnt FROM job_tasks WHERE job_id = ? AND status != 'completed'")
              .get(taskRow.job_id) as { cnt: number }
            if (remaining && remaining.cnt === 0) {
              this.db
                .prepare("UPDATE jobs SET status = 'completed', updated_at = ? WHERE id = ?")
                .run(Date.now(), taskRow.job_id)
            }
          }
        }
      }
    })

    tx()
  }

  // 3D Graph operations
  insertNode3D(
    id: string,
    layer: string,
    type: string,
    label: string,
    x: number,
    y: number,
    z: number,
    file?: string,
    line?: number,
    metadata: Record<string, unknown> = {}
  ): void {
    this.db
      .prepare(
        'INSERT OR REPLACE INTO graph_nodes_3d (id, layer, type, label, x, y, z, file, line, metadata) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .run(id, layer, type, label, x, y, z, file ?? '', line ?? 0, JSON.stringify(metadata))
  }

  insertEdge3D(fromId: string, toId: string, kind: string, label?: string, metadata: Record<string, unknown> = {}): void {
    const id = `${fromId}->${toId}->${kind}`
    this.db
      .prepare(
        'INSERT OR REPLACE INTO graph_edges_3d (id, from_id, to_id, kind, label, metadata) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run(id, fromId, toId, kind, label ?? kind, JSON.stringify(metadata))
  }

  getNodes3D(layer?: string): any[] {
    if (layer) {
      return this.db.prepare(`SELECT * FROM graph_nodes_3d WHERE layer = ? ${NODE_ORDER}`).all(layer)
    }
    return this.db.prepare(`SELECT * FROM graph_nodes_3d ${NODE_ORDER}`).all()
  }

  getEdges3D(): any[] {
    return this.db.prepare('SELECT * FROM graph_edges_3d ORDER BY id').all()
  }

  // Flow operations
  saveFlow(
    id: string,
    name: string,
    trigger: string,
    file: string,
    line: number,
    mermaidChart: string,
    steps: any[]
  ): void {
    this.db
      .prepare(
        'INSERT OR REPLACE INTO flow_definitions (id, name, trigger, file, line, mermaid_chart, steps_json) VALUES (?, ?, ?, ?, ?, ?, ?)'
      )
      .run(id, name, trigger, file, line, mermaidChart, JSON.stringify(steps))
  }

  getFlows(): any[] {
    return this.db.prepare('SELECT * FROM flow_definitions ORDER BY id').all()
  }

  getFlow(name: string): any {
    return this.db
      .prepare('SELECT * FROM flow_definitions WHERE name LIKE ? OR id LIKE ? ORDER BY id LIMIT 1')
      .get(`%${name}%`, `%${name}%`)
  }

  close(): void {
    try {
      this.db.pragma('wal_checkpoint(TRUNCATE)')
    } catch {}
    this.db.close()
  }
}