import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import { DB, JsonlStore, Ledger, Source, Confidence } from '../../packages/dictionary/src'
import { cleanup, makeTempProject, seedProject } from '../helpers'

describe('Hardcore Suite 3: Byzantine Disk Corruption & Auto-Healing Ledger Recovery', () => {
  let root: string

  beforeEach(() => {
    root = makeTempProject()
    seedProject(root)
  })

  afterEach(() => {
    try {
      cleanup(root)
    } catch {}
  })

  it('heals and recovers valid events when events.jsonl suffers mid-write power cut truncation', () => {
    const ledgerDir = path.join(root, '.esc', 'ledger')
    const ledger = new Ledger(ledgerDir)

    // Write 3 valid events
    ledger.append({ branch: 'main', commit: 'c1', source: Source.Human, confidence: Confidence.High, evidence: 'event 1' })
    ledger.append({ branch: 'main', commit: 'c2', source: Source.Agent, confidence: Confidence.High, evidence: 'event 2' })
    ledger.append({ branch: 'main', commit: 'c3', source: Source.Parser, confidence: Confidence.High, evidence: 'event 3' })

    const eventsBefore = ledger.replay()
    expect(eventsBefore).toHaveLength(3)

    // Simulate abrupt power cut / mid-write crash leaving a truncated corrupted trailing line
    const eventsFile = path.join(ledgerDir, 'events.jsonl')
    fs.appendFileSync(eventsFile, '{"id":"broken-event-4", "commit":"c4", "trunc\u0000\u0000\n', 'utf-8')

    // Replay should skip the corrupted line and safely return the 3 valid events without throwing
    const eventsAfter = ledger.replay()
    expect(eventsAfter).toHaveLength(3)
    expect(eventsAfter[0].commit).toBe('c1')
    expect(eventsAfter[2].commit).toBe('c3')
  })

  it('tolerates truncated partial lines in JsonlStore graph node and edge stores', () => {
    const store = new JsonlStore(root)

    // Append a valid edge
    store.upsertEdge({
      from: 'file:src/a.ts',
      to: 'file:src/b.ts',
      kind: 'imports',
      source: 'parsed',
      resolved: true,
    })

    expect(store.getEdges().length).toBeGreaterThanOrEqual(1)

    // Inject corrupted partial JSON into edges.jsonl
    const edgesFile = path.join(root, '.esc', 'graph', 'edges.jsonl')
    fs.appendFileSync(edgesFile, '{"from":"file:corrupted", "to":\n', 'utf-8')

    // getEdges() must not throw and must return the valid edge
    const edges = store.getEdges()
    expect(edges.length).toBeGreaterThanOrEqual(1)
    expect(edges.some((e) => e.from === 'file:src/a.ts')).toBe(true)
  })

  it('detects SQLite header corruption and validates database backup restoration', () => {
    const dbPath = path.join(root, '.esc', 'test.sqlite')
    const db = new DB(dbPath)

    try {
      db.verifyIntegrity()
      db.insertFile('hash-safe', 'src/safe.ts', 100, Date.now(), 'added')
      db.backup()
    } finally {
      db.close()
    }

    // SQLite backup exists
    const backupPath = dbPath + '.bak'
    expect(fs.existsSync(backupPath)).toBe(true)

    // Maliciously corrupt the original database by overwriting its first 64 bytes with garbage
    const fd = fs.openSync(dbPath, 'r+')
    fs.writeSync(fd, Buffer.alloc(64, 0xff), 0, 64, 0)
    fs.closeSync(fd)

    // Opening corrupted file should fail integrity check or throw
    let corrupted = false
    try {
      const badDb = new DB(dbPath)
      badDb.verifyIntegrity()
      badDb.close()
    } catch {
      corrupted = true
    }
    expect(corrupted).toBe(true)

    // Restoring from backup restores 100% clean integrity
    if (fs.existsSync(dbPath + '-wal')) fs.unlinkSync(dbPath + '-wal')
    if (fs.existsSync(dbPath + '-shm')) fs.unlinkSync(dbPath + '-shm')
    fs.copyFileSync(backupPath, dbPath)
    const recoveredDb = new DB(dbPath)
    try {
      recoveredDb.verifyIntegrity()
      expect(recoveredDb.getFiles().has('src/safe.ts')).toBe(true)
    } finally {
      recoveredDb.close()
    }
  })
})
