import * as fs from 'fs'
import * as path from 'path'
import * as crypto from 'crypto'
import { contentHash } from './hashing'
import { Confidence, Source } from './types'

function generateUuid(): string {
  return crypto.randomUUID()
}

export interface LedgerEvent {
  id: string
  ts: number
  branch: string
  commit: string
  source: Source
  confidence: Confidence
  evidence: string
  sourceHash: string
  agentId?: string
  taskId?: string
  revision?: string | number
  eventType?: string
}

export class Ledger {
  private ledgerPath: string

  constructor(ledgerPath: string = '.esc/ledger') {
    this.ledgerPath = ledgerPath
    if (!fs.existsSync(this.ledgerPath)) {
      fs.mkdirSync(this.ledgerPath, { recursive: true })
    }
  }

  append(
    event: Omit<LedgerEvent, 'id' | 'ts' | 'sourceHash'> & {
      ts?: number
      sourceHash?: string
    }
  ): string {
    const id = generateUuid()
    const now = event.ts ?? Date.now()
    const sourceHash =
      event.sourceHash ?? (event.source === 'parser' ? contentHash(event.evidence) : '')
    const ledgerEvent: LedgerEvent = {
      id,
      ts: now,
      branch: event.branch,
      commit: event.commit,
      source: event.source,
      confidence: event.confidence,
      evidence: event.evidence,
      sourceHash,
      ...(event.agentId ? { agentId: event.agentId } : {}),
      ...(event.taskId ? { taskId: event.taskId } : {}),
      ...(event.revision !== undefined ? { revision: event.revision } : {}),
      ...(event.eventType ? { eventType: event.eventType } : {}),
    }

    const line = JSON.stringify(ledgerEvent) + '\n'
    const filePath = path.join(this.ledgerPath, 'events.jsonl')

    fs.appendFileSync(filePath, line)
    return id
  }

  replay(): LedgerEvent[] {
    const filePath = path.join(this.ledgerPath, 'events.jsonl')
    if (!fs.existsSync(filePath)) {
      return []
    }
    const content = fs.readFileSync(filePath, 'utf-8')
    const events: LedgerEvent[] = []
    for (const rawLine of content.split('\n')) {
      const line = rawLine.trim()
      if (!line) continue
      try {
        events.push(JSON.parse(line))
      } catch {
        // Skip truncated or corrupted partial records gracefully
      }
    }
    return events
  }

  merge(other: Ledger): void {
    const otherEvents = other.replay()
    const thisEvents = this.replay()
    const existingIds = new Set(thisEvents.map((e) => e.id))
    const filePath = path.join(this.ledgerPath, 'events.jsonl')

    for (const event of otherEvents) {
      if (!existingIds.has(event.id)) {
        fs.appendFileSync(filePath, JSON.stringify(event) + '\n')
        existingIds.add(event.id)
      }
    }
  }
}