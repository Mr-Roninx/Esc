import * as fs from 'fs'
import * as path from 'path'
import * as crypto from 'crypto'

export interface SessionRecord {
  sessionId: string
  agentId: string
  model: string
  role: string
  startedAt: string
  lastActiveAt: string
}

export interface AdvisoryLease {
  id: string
  resourcePath: string
  agentId: string
  sessionId: string
  acquiredAt: string
  expiresAt: string
  ttlSeconds: number
  fencingToken: number
}

export interface LeaseResult {
  success: boolean
  lease?: AdvisoryLease
  conflict?: AdvisoryLease
  message: string
}

export interface FencingVerificationResult {
  valid: boolean
  reason?: 'VALID' | 'LEASE_NOT_FOUND' | 'LEASE_EXPIRED' | 'TOKEN_MISMATCH'
  expiresAt?: string
  expiredMsAgo?: number
  activeToken?: number
  activeAgentId?: string
}

function normalizeResourcePath(resourcePath: string): string {
  return resourcePath.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '')
}

/** True when both paths are the same resource, or one is a folder containing the other. */
export function resourcesOverlap(first: string, second: string): boolean {
  const a = normalizeResourcePath(first)
  const b = normalizeResourcePath(second)
  const isRoot = (p: string) => p === '' || p === '.'
  return isRoot(a) || isRoot(b) || a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`)
}

export class ConcurrencyManager {
  private readonly projectRoot: string
  private readonly sessionsDir: string
  private readonly locksDir: string

  constructor(projectRoot: string = process.cwd()) {
    this.projectRoot = path.resolve(projectRoot)
    this.sessionsDir = path.join(this.projectRoot, '.esc', 'sessions')
    this.locksDir = path.join(this.projectRoot, '.esc', 'locks')
    fs.mkdirSync(this.sessionsDir, { recursive: true })
    fs.mkdirSync(this.locksDir, { recursive: true })
  }

  public registerSession(params: {
    sessionId: string
    agentId: string
    model?: string
    role?: string
  }): SessionRecord {
    const session: SessionRecord = {
      sessionId: params.sessionId,
      agentId: params.agentId,
      model: params.model ?? 'unknown',
      role: params.role ?? 'builder',
      startedAt: new Date().toISOString(),
      lastActiveAt: new Date().toISOString(),
    }
    const safeFile = params.sessionId.replace(/[^a-zA-Z0-9_-]/g, '_') + '.json'
    fs.writeFileSync(path.join(this.sessionsDir, safeFile), JSON.stringify(session, null, 2), 'utf-8')
    return session
  }

  public listSessions(): SessionRecord[] {
    const sessions: SessionRecord[] = []
    if (!fs.existsSync(this.sessionsDir)) return sessions
    for (const f of fs.readdirSync(this.sessionsDir)) {
      if (!f.endsWith('.json')) continue
      try {
        const s = JSON.parse(fs.readFileSync(path.join(this.sessionsDir, f), 'utf-8'))
        sessions.push(s)
      } catch {
        // ignore
      }
    }
    return sessions
  }

  private findOverlappingLease(resource: string, agentId: string, sessionId: string): AdvisoryLease | undefined {
    return this.listActiveLeases().find(
      (l) =>
        (l.agentId !== agentId || l.sessionId !== sessionId) &&
        resourcesOverlap(resource, l.resourcePath)
    )
  }

  private getLockId(normResource: string): string {
    return crypto.createHash('sha256').update(normResource).digest('hex').slice(0, 32)
  }

  private getLockFilePaths(resourcePath: string): { normResource: string; lockId: string; lockFile: string; mutexFile: string } {
    const normResource = normalizeResourcePath(resourcePath)
    const lockId = this.getLockId(normResource)
    return {
      normResource,
      lockId,
      lockFile: path.join(this.locksDir, `${lockId}.json`),
      mutexFile: path.join(this.locksDir, `${lockId}.lock`),
    }
  }

  private withFileMutex<T>(mutexFile: string, fn: () => T): T {
    const deadline = Date.now() + 2000
    let acquired = false
    while (Date.now() < deadline) {
      try {
        const fd = fs.openSync(mutexFile, 'wx')
        fs.writeSync(fd, `${process.pid}:${Date.now()}`)
        fs.closeSync(fd)
        acquired = true
        break
      } catch (err: any) {
        if (err?.code === 'EEXIST') {
          try {
            const st = fs.statSync(mutexFile)
            if (Date.now() - st.mtimeMs > 10_000) {
              fs.unlinkSync(mutexFile)
              continue
            }
          } catch {}
          const until = Date.now() + 5
          while (Date.now() < until) { /* yield */ }
          continue
        }
        throw err
      }
    }
    if (!acquired) {
      throw new Error(`Timed out waiting for lock mutex ${path.basename(mutexFile)}`)
    }
    try {
      return fn()
    } finally {
      try {
        fs.unlinkSync(mutexFile)
      } catch {}
    }
  }

  private writeFileAtomic(filePath: string, content: string): void {
    const tmp = `${filePath}.${crypto.randomUUID()}.tmp`
    try {
      fs.writeFileSync(tmp, content, 'utf-8')
      fs.renameSync(tmp, filePath)
    } finally {
      if (fs.existsSync(tmp)) {
        try {
          fs.unlinkSync(tmp)
        } catch {}
      }
    }
  }

  public acquireLease(params: {
    agentId: string
    sessionId: string
    resourcePath: string
    ttlSeconds?: number
  }): LeaseResult {
    const ttlSeconds = params.ttlSeconds ?? 300
    const { normResource, lockId, lockFile, mutexFile } = this.getLockFilePaths(params.resourcePath)
    // A folder and a file inside it have different lock files, so acquisitions are serialized
    const acquireMutex = path.join(this.locksDir, 'acquire.lock')

    return this.withFileMutex(acquireMutex, () => this.withFileMutex(mutexFile, () => {
      const now = Date.now()
      const expiresAtMs = now + ttlSeconds * 1000

      const existing = this.findOverlappingLease(normResource, params.agentId, params.sessionId)
      if (existing) {
        const via = existing.resourcePath === normResource ? '' : ` through "${existing.resourcePath}"`
        return {
          success: false,
          conflict: existing,
          message: `Resource "${normResource}" is currently locked by agent "${existing.agentId}"${via} until ${existing.expiresAt}`,
        }
      }

      const lease: AdvisoryLease = {
        id: lockId,
        resourcePath: normResource,
        agentId: params.agentId,
        sessionId: params.sessionId,
        acquiredAt: new Date(now).toISOString(),
        expiresAt: new Date(expiresAtMs).toISOString(),
        ttlSeconds,
        fencingToken: this.getNextFencingToken(),
      }

      this.writeFileAtomic(lockFile, JSON.stringify(lease, null, 2))
      return {
        success: true,
        lease,
        message: `Successfully acquired advisory lease on "${normResource}" for ${ttlSeconds}s`,
      }
    }))
  }

  public releaseLease(agentId: string, resourcePath: string, fencingToken?: number): boolean {
    const { lockFile, mutexFile } = this.getLockFilePaths(resourcePath)

    return this.withFileMutex(mutexFile, () => {
      if (!fs.existsSync(lockFile)) return false
      try {
        const existing: AdvisoryLease = JSON.parse(fs.readFileSync(lockFile, 'utf-8'))
        if (existing.agentId === agentId) {
          if (fencingToken !== undefined && existing.fencingToken !== fencingToken) {
            return false // Stale fencing token
          }
          fs.unlinkSync(lockFile)
          return true
        }
        return false
      } catch {
        return false
      }
    })
  }

  public checkFencingToken(resourcePath: string, token: number): FencingVerificationResult {
    const { lockFile } = this.getLockFilePaths(resourcePath)

    if (!fs.existsSync(lockFile)) {
      return { valid: false, reason: 'LEASE_NOT_FOUND' }
    }
    try {
      const existing: AdvisoryLease = JSON.parse(fs.readFileSync(lockFile, 'utf-8'))
      const now = Date.now()
      const exp = new Date(existing.expiresAt).getTime()
      if (exp <= now) {
        return {
          valid: false,
          reason: 'LEASE_EXPIRED',
          expiresAt: existing.expiresAt,
          expiredMsAgo: now - exp,
          activeToken: existing.fencingToken,
          activeAgentId: existing.agentId,
        }
      }
      if (existing.fencingToken !== token) {
        return {
          valid: false,
          reason: 'TOKEN_MISMATCH',
          expiresAt: existing.expiresAt,
          activeToken: existing.fencingToken,
          activeAgentId: existing.agentId,
        }
      }
      return {
        valid: true,
        reason: 'VALID',
        expiresAt: existing.expiresAt,
        activeToken: existing.fencingToken,
        activeAgentId: existing.agentId,
      }
    } catch {
      return { valid: false, reason: 'LEASE_NOT_FOUND' }
    }
  }

  public verifyFencingToken(resourcePath: string, token: number): boolean {
    return this.checkFencingToken(resourcePath, token).valid
  }

  public renewLease(params: {
    agentId: string
    resourcePath: string
    fencingToken: number
    ttlSeconds?: number
  }): LeaseResult {
    const { normResource, lockFile, mutexFile } = this.getLockFilePaths(params.resourcePath)
    const acquireMutex = path.join(this.locksDir, 'acquire.lock')

    return this.withFileMutex(acquireMutex, () => this.withFileMutex(mutexFile, () => {
      if (!fs.existsSync(lockFile)) {
        return { success: false, message: `No active lease on "${normResource}" to renew` }
      }

      try {
        const existing: AdvisoryLease = JSON.parse(fs.readFileSync(lockFile, 'utf-8'))
        if (existing.agentId !== params.agentId || existing.fencingToken !== params.fencingToken) {
          return {
            success: false,
            conflict: existing,
            message: `Cannot renew lease: Fencing token ${params.fencingToken} is invalid or lease was usurped by newer holder`,
          }
        }

        // An expired lease may have been overtaken by one on a parent folder or a file inside it
        const overlapping = this.findOverlappingLease(normResource, existing.agentId, existing.sessionId)
        if (overlapping) {
          return {
            success: false,
            conflict: overlapping,
            message: `Cannot renew lease: "${overlapping.resourcePath}" is now locked by agent "${overlapping.agentId}"`,
          }
        }

        const ttlSeconds = params.ttlSeconds ?? existing.ttlSeconds
        const now = Date.now()
        const updated: AdvisoryLease = {
          ...existing,
          expiresAt: new Date(now + ttlSeconds * 1000).toISOString(),
          ttlSeconds,
        }
        this.writeFileAtomic(lockFile, JSON.stringify(updated, null, 2))
        return { success: true, lease: updated, message: `Successfully renewed lease on "${normResource}"` }
      } catch (err) {
        return { success: false, message: `Failed to renew lease: ${String(err)}` }
      }
    }))
  }

  private getNextFencingToken(): number {
    const counterFile = path.join(this.locksDir, 'fencing.counter')
    const counterMutex = path.join(this.locksDir, 'fencing.lock')
    return this.withFileMutex(counterMutex, () => {
      let current = 1
      if (fs.existsSync(counterFile)) {
        try {
          const parsed = parseInt(fs.readFileSync(counterFile, 'utf-8').trim(), 10)
          current = Number.isFinite(parsed) ? parsed + 1 : Date.now()
        } catch {
          current = Date.now()
        }
      }
      this.writeFileAtomic(counterFile, String(current))
      return current
    })
  }

  public listActiveLeases(): AdvisoryLease[] {
    const active: AdvisoryLease[] = []
    const now = Date.now()
    if (!fs.existsSync(this.locksDir)) return active

    for (const f of fs.readdirSync(this.locksDir)) {
      if (!f.endsWith('.json')) continue
      const lockPath = path.join(this.locksDir, f)
      try {
        const lease: AdvisoryLease = JSON.parse(fs.readFileSync(lockPath, 'utf-8'))
        const exp = new Date(lease.expiresAt).getTime()
        if (exp > now) {
          active.push(lease)
        } else {
          // auto-clean expired lock
          try {
            fs.unlinkSync(lockPath)
          } catch {}
        }
      } catch {
        // ignore
      }
    }

    return active
  }

  public checkConflicts(agentId: string, resourcePaths: string[]): AdvisoryLease[] {
    const active = this.listActiveLeases()
    const conflicts: AdvisoryLease[] = []

    for (const r of resourcePaths) {
      const norm = normalizeResourcePath(r)
      const match = active.find(
        (l) =>
          l.agentId !== agentId && resourcesOverlap(norm, l.resourcePath)
      )
      if (match) {
        conflicts.push(match)
      }
    }

    return conflicts
  }
}
