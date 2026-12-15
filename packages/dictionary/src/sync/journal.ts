import * as fs from 'fs'
import * as path from 'path'
import * as crypto from 'crypto'
import { ChangeJournalRecord, ChangeType } from './types'

export interface JournalOptions {
  projectRoot: string
  journalPath?: string
  debounceMs?: number
  maxCoalesceWindowMs?: number
}

export class ChangeJournal {
  private readonly projectRoot: string
  private readonly journalFilePath: string
  private readonly debounceMs: number
  private readonly maxCoalesceWindowMs: number

  private events: ChangeJournalRecord[] = []
  private pendingByPath: Map<string, { record: ChangeJournalRecord; firstSeen: number }> = new Map()
  private debounceTimers: Map<string, NodeJS.Timeout> = new Map()
  private flushCallback?: (records: ChangeJournalRecord[]) => Promise<void> | void

  private eventsSeenCount = 0
  private eventsCoalescedCount = 0
  private eventsDroppedCount = 0

  constructor(options: JournalOptions) {
    this.projectRoot = path.resolve(options.projectRoot)
    const syncDir = path.join(this.projectRoot, '.esc', 'sync')
    if (!fs.existsSync(syncDir)) {
      fs.mkdirSync(syncDir, { recursive: true })
    }
    this.journalFilePath = options.journalPath ?? path.join(syncDir, 'journal.jsonl')
    this.debounceMs = options.debounceMs ?? 1000
    this.maxCoalesceWindowMs = options.maxCoalesceWindowMs ?? 10000

    this.recover()
  }

  public setFlushCallback(callback: (records: ChangeJournalRecord[]) => Promise<void> | void): void {
    this.flushCallback = callback
  }

  public getStats() {
    return {
      seen: this.eventsSeenCount,
      coalesced: this.eventsCoalescedCount,
      dropped: this.eventsDroppedCount,
      pending: this.getPending().length,
    }
  }

  public append(input: {
    path: string
    type: ChangeType
    oldPath?: string
    fileHash?: string
  }): ChangeJournalRecord {
    this.eventsSeenCount++
    const normalizedPath = input.path.replace(/\\/g, '/')
    const now = Date.now()
    const iso = new Date(now).toISOString()
    const eventId = `evt:${crypto.randomBytes(8).toString('hex')}`

    const existing = this.pendingByPath.get(normalizedPath)

    if (existing) {
      this.eventsCoalescedCount++
      const firstSeen = existing.firstSeen
      const prevType = existing.record.type

      // Coalescing logic (§ 10.5 / § 10.7)
      let finalType: ChangeType = input.type
      if (prevType === 'create' && input.type === 'modify') {
        finalType = 'create'
      } else if (prevType === 'create' && input.type === 'delete') {
        // Created and deleted within same window -> mark existing event ignored so no phantom pending record remains
        existing.record.status = 'ignored'
        existing.record.timestamp = iso
        this.pendingByPath.delete(normalizedPath)
        const timer = this.debounceTimers.get(normalizedPath)
        if (timer) clearTimeout(timer)
        this.debounceTimers.delete(normalizedPath)
        this.eventsDroppedCount++
        this.rewriteJournal()
        return {
          eventId,
          timestamp: iso,
          path: normalizedPath,
          type: 'delete',
          status: 'ignored',
        }
      } else if (prevType === 'modify' && input.type === 'delete') {
        finalType = 'delete'
      }

      existing.record.type = finalType
      existing.record.fileHash = input.fileHash
      existing.record.timestamp = iso
      this.rewriteJournal()

      // Schedule debounce unless exceeding maxCoalesceWindowMs
      const timer = this.debounceTimers.get(normalizedPath)
      if (timer) clearTimeout(timer)

      if (now - firstSeen >= this.maxCoalesceWindowMs) {
        // Max window hit, flush immediately
        this.debounceTimers.delete(normalizedPath)
        this.flushPath(normalizedPath)
      } else {
        const newTimer = setTimeout(() => {
          this.debounceTimers.delete(normalizedPath)
          this.flushPath(normalizedPath)
        }, this.debounceMs)
        this.debounceTimers.set(normalizedPath, newTimer)
      }

      return existing.record
    }

    // New event for this path
    const record: ChangeJournalRecord = {
      eventId,
      timestamp: iso,
      path: normalizedPath,
      type: input.type,
      oldPath: input.oldPath,
      fileHash: input.fileHash,
      status: 'pending',
    }

    this.pendingByPath.set(normalizedPath, { record, firstSeen: now })
    this.events.push(record)
    this.persistEvent(record)

    const timer = setTimeout(() => {
      this.debounceTimers.delete(normalizedPath)
      this.flushPath(normalizedPath)
    }, this.debounceMs)
    this.debounceTimers.set(normalizedPath, timer)

    return record
  }

  private flushPath(filePath: string): void {
    const entry = this.pendingByPath.get(filePath)
    if (!entry) return
    this.pendingByPath.delete(filePath)

    if (this.flushCallback) {
      Promise.resolve(this.flushCallback([entry.record])).catch((err) => {
        console.error(`[ChangeJournal] flush error for ${filePath}:`, err)
      })
    }
  }

  public flushAll(): ChangeJournalRecord[] {
    for (const timer of this.debounceTimers.values()) {
      clearTimeout(timer)
    }
    this.debounceTimers.clear()

    const flushed: ChangeJournalRecord[] = []
    for (const [_, entry] of this.pendingByPath.entries()) {
      flushed.push(entry.record)
    }
    this.pendingByPath.clear()

    if (flushed.length > 0 && this.flushCallback) {
      Promise.resolve(this.flushCallback(flushed)).catch((err) => {
        console.error('[ChangeJournal] flushAll error:', err)
      })
    }
    return flushed
  }

  public getPending(): ChangeJournalRecord[] {
    return this.events.filter((e) => e.status === 'pending' || e.status === 'coalesced')
  }

  public getHistory(): ChangeJournalRecord[] {
    return [...this.events]
  }

  public markCommitted(eventIds: string[], revision: number): void {
    const idSet = new Set(eventIds)
    for (const ev of this.events) {
      if (idSet.has(ev.eventId)) {
        ev.status = 'committed'
        ev.committedRevision = revision
      }
    }
    this.rewriteJournal()
  }

  public markIgnored(eventIds: string[]): void {
    const idSet = new Set(eventIds)
    for (const ev of this.events) {
      if (idSet.has(ev.eventId)) {
        ev.status = 'ignored'
      }
    }
    this.rewriteJournal()
  }

  private persistEvent(record: ChangeJournalRecord): void {
    try {
      fs.appendFileSync(this.journalFilePath, JSON.stringify(record) + '\n', 'utf-8')
    } catch {
      // Ignore write errors if directory locked
    }
  }

  private rewriteJournal(): void {
    try {
      const MAX_EVENTS = 2000
      if (this.events.length > MAX_EVENTS) {
        const pending = this.events.filter((e) => e.status === 'pending' || e.status === 'coalesced')
        const nonPending = this.events.filter((e) => e.status !== 'pending' && e.status !== 'coalesced')
        const keepNonPending = Math.max(0, MAX_EVENTS - pending.length)
        this.events = [...nonPending.slice(-keepNonPending), ...pending]
      }
      const content = this.events.map((e) => JSON.stringify(e)).join('\n') + (this.events.length > 0 ? '\n' : '')
      const tmpPath = `${this.journalFilePath}.tmp.${crypto.randomUUID()}`
      fs.writeFileSync(tmpPath, content, 'utf-8')
      fs.renameSync(tmpPath, this.journalFilePath)
    } catch {
      // Fallback
    }
  }

  public recover(): void {
    this.events = []
    this.pendingByPath.clear()
    if (!fs.existsSync(this.journalFilePath)) return

    try {
      const content = fs.readFileSync(this.journalFilePath, 'utf-8')
      const lines = content.split('\n').filter((l) => l.trim().length > 0)
      for (const line of lines) {
        try {
          const rec = JSON.parse(line) as ChangeJournalRecord
          this.events.push(rec)
          if (rec.status === 'pending' || rec.status === 'coalesced') {
            this.pendingByPath.set(rec.path, { record: rec, firstSeen: Date.now() })
          }
        } catch {
          // Skip corrupt line
        }
      }
    } catch {
      // Failed to recover
    }
  }

  public close(): void {
    for (const timer of this.debounceTimers.values()) {
      clearTimeout(timer)
    }
    this.debounceTimers.clear()
  }
}
