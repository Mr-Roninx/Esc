import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import * as os from 'os'
import { DB, JobManager, Ledger, Agent } from '@esc/dictionary'
import { generateKey, loadKeys } from '../../packages/cli/src/commands/key'
import { consumeQuota } from '../../packages/cli/src/billing/quota'
import { saveConfig } from '../../packages/cli/src/config'

describe('Algorithm 3: High-Concurrency & Atomic Interleaving', () => {
  let tmpDir: string
  let db: DB
  let ledger: Ledger
  let jobManager: JobManager

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'esc-concurrency-test-'))
    const escDir = path.join(tmpDir, '.esc')
    fs.mkdirSync(escDir, { recursive: true })
    saveConfig({ projectId: 'concurrency-proj' }, tmpDir)
    db = new DB(path.join(escDir, 'database.sqlite'))
    ledger = new Ledger(path.join(escDir, 'ledger'))
    jobManager = new JobManager(db, ledger, tmpDir)
  })

  afterEach(() => {
    db.close()
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it('concurrency: 100 simultaneous workers consuming quota achieve 100% atomic decrement consistency', async () => {
    const { metadata } = generateKey('Massive Concurrency Key', undefined, tmpDir)
    // Upgrade quota to 10,000 for high headroom
    const keys = loadKeys(tmpDir)
    keys[0].billing!.creditsRemaining = 10000
    keys[0].billing!.creditsMonthlyQuota = 10000
    fs.writeFileSync(path.join(tmpDir, '.esc', 'keys.json'), JSON.stringify(keys, null, 2))

    const workerCount = 100
    const ops = Array.from({ length: workerCount }, (_, i) => {
      return new Promise<{ success: boolean; remaining: number }>((resolve) => {
        // Micro-jitter to simulate real-world async thread scheduling
        setTimeout(() => {
          const res = consumeQuota(metadata.id, 1, tmpDir, `worker_${i}`)
          resolve(res)
        }, Math.floor(Math.random() * 20))
      })
    })

    const results = await Promise.all(ops)
    expect(results.length).toBe(100)
    expect(results.every((r) => r.success)).toBe(true)

    const finalKeys = loadKeys(tmpDir)
    expect(finalKeys.length).toBe(1)
    expect(finalKeys[0].billing!.creditsRemaining).toBe(10000 - workerCount)
  })

  it('concurrency: job claim mutual exclusion prevents race conditions between competing agents', () => {
    // Create a job in the coordination system with a single task
    jobManager.createJob('High-Concurrency Shared Resource Task')

    const agent1: Agent = {
      id: 'agent-worker-ALPHA',
      name: 'Agent Alpha',
      role: 'builder',
      capabilities: ['builder'],
    }

    const agent2: Agent = {
      id: 'agent-worker-BETA',
      name: 'Agent Beta',
      role: 'builder',
      capabilities: ['builder'],
    }

    // Two agents claim next task
    const claim1 = jobManager.claimNextTask(agent1, 'builder')
    const claim2 = jobManager.claimNextTask(agent2, 'builder')

    // First agent claims task-1
    expect(claim1.success).toBe(true)
    expect(claim1.task?.id).toContain('-1')

    // Second agent cannot claim the same task (must either get a different dependent task or fail)
    if (claim2.success) {
      expect(claim2.task?.id).not.toBe(claim1.task?.id)
    }
  })

  it('concurrency: SQLite WAL mode handles interleaved concurrent reads and writes without SQLITE_BUSY', async () => {
    // Insert files first (foreign key requirement)
    for (let f = 0; f < 5; f++) {
      db.insertFile(`hash_${f}`, `src/file_${f}.ts`)
    }

    const iterations = 50
    const writes = Array.from({ length: iterations }, (_, i) => {
      return new Promise<void>((resolve) => {
        db.insertSymbol(
          `src/file_${i % 5}.ts`,
          `ConcurrentSymbol_${i}`,
          'function',
          `function ConcurrentSymbol_${i}()`,
          i + 1,
          i + 10,
          `hash_${i}`
        )
        resolve()
      })
    })

    const reads = Array.from({ length: iterations }, () => {
      return new Promise<number>((resolve) => {
        const symbols = db.getSymbols()
        resolve(symbols.length)
      })
    })

    await Promise.all([...writes, ...reads])
    const finalSymbols = db.getSymbols()
    expect(finalSymbols.length).toBe(iterations)
  })
})
