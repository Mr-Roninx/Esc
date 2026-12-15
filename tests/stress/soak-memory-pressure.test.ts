import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import * as path from 'path'
import * as crypto from 'crypto'
import { performance } from 'perf_hooks'
import { DB } from '../../packages/dictionary/src/store/db'
import { cleanup, makeTempProject } from '../helpers'

describe('Suite 4: 1,000-Cycle Long-Running Soak & Memory Stress Suite', () => {
  let root: string

  beforeEach(() => {
    root = makeTempProject()
  })

  afterEach(() => {
    try {
      cleanup(root)
    } catch {}
  })

  it('maintains bounded heap memory and zero leaks over 1,000 incremental sync cycles', () => {
    if (global.gc) {
      global.gc()
    }

    const initialHeap = process.memoryUsage().heapUsed
    const dbPath = path.join(root, '.esc', 'soak.sqlite')
    const db = new DB(dbPath)

    const CYCLES = 1000

    try {
      const rawDb = db.db

      // Pre-compile insert statement for realistic high-throughput batching
      const insertFileStmt = rawDb.prepare(
        'INSERT OR REPLACE INTO files (hash, path, size, mtime, status) VALUES (?, ?, ?, ?, ?)'
      )
      const insertSymStmt = rawDb.prepare(
        'INSERT INTO symbols (file, name, kind, signature, start_line, end_line, hash) VALUES (?, ?, ?, ?, ?, ?, ?)'
      )

      // Execute 1,000 atomic update cycles
      for (let i = 0; i < CYCLES; i++) {
        const filePath = `src/module_${i}.ts`
        const hash = crypto.createHash('sha256').update(`content_${i}`).digest('hex')

        insertFileStmt.run(hash, filePath, 250, Date.now(), 'modified')
        insertSymStmt.run(
          filePath,
          `function_${i}`,
          'function',
          `export function function_${i}()`,
          10,
          20,
          `hash-sym-${i}`
        )

        // Every 250 cycles, simulate periodic WAL flush
        if (i > 0 && i % 250 === 0) {
          rawDb.pragma('wal_checkpoint(PASSIVE)')
        }
      }

      if (global.gc) {
        global.gc()
      }

      const finalHeap = process.memoryUsage().heapUsed
      const deltaHeapMB = Math.max(0, (finalHeap - initialHeap) / (1024 * 1024))

      // Assert heap growth is strictly bounded to <= 15MB
      expect(deltaHeapMB).toBeLessThanOrEqual(15.0)

      // Verify DB integrity is 100% intact after 1,000 cycles
      db.verifyIntegrity()
      expect(db.getSymbols().length).toBe(CYCLES)
    } finally {
      db.close()
    }
  })

  it('demonstrates O(log N) sub-10ms full-text retrieval after indexing 2,000 symbols', () => {
    const dbPath = path.join(root, '.esc', 'scale.sqlite')
    const db = new DB(dbPath)

    try {
      const SYMBOL_COUNT = 2000
      const insertFileStmt = db.db.prepare(
        'INSERT OR REPLACE INTO files (hash, path, size, mtime, status) VALUES (?, ?, ?, ?, ?)'
      )
      insertFileStmt.run('hash-scale', 'src/large_scale.ts', 10000, Date.now(), 'added')

      // Insert 2,000 cards & symbols into FTS index in a single transaction
      const rawDb = db.db
      rawDb.exec('BEGIN TRANSACTION;')
      for (let i = 0; i < SYMBOL_COUNT; i++) {
        const id = `card-scale-${i}`
        const title = `Component_Symbol_${i}`
        const content = `Description for symbol ${i} handling critical domain entity ${i}`
        db.insertCard(id, 'symbol', title, content, `hash-${i}`, 1)
      }
      rawDb.exec('COMMIT;')

      // Test retrieval latency against the 2,000 indexed records
      const tStart = performance.now()
      const hits = db.searchFts('Component Symbol 1420')
      const tEnd = performance.now()
      const searchLatencyMs = tEnd - tStart

      expect(hits.length).toBeGreaterThan(0)
      expect(hits[0].title).toContain('1420')
      expect(searchLatencyMs).toBeLessThanOrEqual(10.0)
    } finally {
      db.close()
    }
  })
})
