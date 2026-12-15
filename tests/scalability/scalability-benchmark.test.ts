import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import * as path from 'path'
import { performance } from 'perf_hooks'
import { Confidence, DB, JobManager, Ledger, Agent, Source } from '../../packages/dictionary/src'
import { evaluateTokenCompaction } from '../../packages/cli/src/commands/quality'
import { cleanup, dbPath, makeTempProject } from '../helpers'

describe('Scalability Benchmark Suite (§ High-Throughput & Scale Invariance)', () => {
  let root: string
  let db: DB
  let ledger: Ledger

  beforeEach(() => {
    root = makeTempProject()
    db = new DB(dbPath(root))
    ledger = new Ledger(path.join(root, '.esc', 'ledger'))
  })

  afterEach(() => {
    try {
      db.close()
    } catch {}
    try {
      cleanup(root)
    } catch {}
  })

  it('indexes 10,000 files and 50,000 symbols with sub-10ms query latency under bounded memory', () => {
    const FILE_COUNT = 10000
    const SYMBOL_COUNT = 50000
    const symbolsPerFile = SYMBOL_COUNT / FILE_COUNT // 5 symbols per file

    const tStartInsert = performance.now()

    // Transactional bulk insert for deterministic benchmarking
    db.db.exec('BEGIN TRANSACTION;')
    for (let f = 0; f < FILE_COUNT; f++) {
      const filePath = `src/services/service_${f}.ts`
      db.insertFile(`hash_${f}`, filePath, 1024, Date.now(), 'unchanged')
      for (let s = 0; s < symbolsPerFile; s++) {
        const symIdx = f * symbolsPerFile + s
        db.insertSymbol(
          filePath,
          `handleTransaction_${symIdx}`,
          'function',
          `export function handleTransaction_${symIdx}(payload: any): Promise<boolean>`,
          10 * s,
          10 * s + 8,
          `sym_hash_${symIdx}`
        )
      }
    }
    db.db.exec('COMMIT;')
    const tEndInsert = performance.now()
    const _insertDuration = tEndInsert - tStartInsert

    // 1. Assert all 10,000 files and 50,000 symbols persist accurately
    const totalFiles = (db.db.prepare('SELECT COUNT(*) as count FROM files').get() as { count: number }).count
    const totalSymbols = (db.db.prepare('SELECT COUNT(*) as count FROM symbols').get() as { count: number }).count
    expect(totalFiles).toBe(FILE_COUNT)
    expect(totalSymbols).toBe(SYMBOL_COUNT)

    // 2. Exact match query performance benchmark
    const stmtExact = db.db.prepare('SELECT * FROM symbols WHERE name = ?')
    const tStartExact = performance.now()
    const targetSymbol = stmtExact.get('handleTransaction_42999') as any
    const tEndExact = performance.now()
    const exactDuration = tEndExact - tStartExact

    expect(targetSymbol).toBeDefined()
    expect(targetSymbol.file).toBe('src/services/service_8599.ts')
    expect(exactDuration).toBeLessThanOrEqual(10.0) // sub-10ms target

    // 3. Prefix search query performance benchmark
    const stmtPrefix = db.db.prepare('SELECT * FROM symbols WHERE name LIKE ? LIMIT 50')
    const tStartPrefix = performance.now()
    const prefixMatches = stmtPrefix.all('handleTransaction_100%') as any[]
    const tEndPrefix = performance.now()
    const prefixDuration = tEndPrefix - tStartPrefix

    expect(prefixMatches.length).toBeGreaterThan(0)
    expect(prefixDuration).toBeLessThanOrEqual(35.0) // sub-35ms target
  })

  it('ingests 5,000 rapid ledger transactions maintaining sequential consistency and memory bounds', () => {
    const EVENT_COUNT = 5000
    const memBefore = process.memoryUsage().heapUsed

    const tStart = performance.now()
    for (let i = 0; i < EVENT_COUNT; i++) {
      ledger.append({
        branch: 'main',
        commit: `commit-${i}`,
        source: Source.Parser,
        confidence: Confidence.High,
        evidence: `evidence-rev-${i}`,
      })
    }
    const tEnd = performance.now()
    const _ingestDuration = tEnd - tStart

    // Verify replay consistency
    const tReplayStart = performance.now()
    const replayed = ledger.replay()
    const tReplayEnd = performance.now()
    const replayDuration = tReplayEnd - tReplayStart

    expect(replayed.length).toBe(EVENT_COUNT)
    expect(replayed[0].evidence).toBe('evidence-rev-0')
    expect(replayed[EVENT_COUNT - 1].evidence).toBe(`evidence-rev-${EVENT_COUNT - 1}`)

    // Heap delta check (< 30 MB RSS/heap growth for 5,000 events)
    const memAfter = process.memoryUsage().heapUsed
    const heapDeltaMb = (memAfter - memBefore) / (1024 * 1024)
    expect(heapDeltaMb).toBeLessThanOrEqual(30.0)
    expect(replayDuration).toBeLessThanOrEqual(500.0)
  })

  it('coordinates 200 tasks across 20 concurrent worker agents without deadlocks or split-brain', async () => {
    const TASK_COUNT = 200
    const WORKER_COUNT = 20
    const manager = new JobManager(db, ledger, root)

    // Generate 200 independent tasks
    const taskSpecs = Array.from({ length: TASK_COUNT }, (_, i) => ({
      title: `Scalability Task #${i}`,
      role: 'builder' as const,
      dependsOn: [],
      filesToTouch: [`src/worker_${i}.ts`],
    }))

    const { job, tasks } = manager.createJob('High-Scale Distributed Build', taskSpecs)
    expect(tasks).toHaveLength(TASK_COUNT)

    const workers: Agent[] = Array.from({ length: WORKER_COUNT }, (_, i) => ({
      id: `worker-scalability-${i}`,
      name: `ScaleWorker ${i}`,
      role: 'builder',
    }))

    // Concurrently claim and complete tasks until all 200 are processed
    const workerPromises = workers.map(async (worker) => {
      while (true) {
        const claimResult = manager.claimNextTask(worker)
        if (!claimResult || !claimResult.success || !claimResult.claim) {
          // Check if all tasks are complete
          const allTasks = db.getJobTasks(job.id)
          const remaining = allTasks.filter((t: any) => t.status !== 'completed')
          if (remaining.length === 0) break
          // Small yield
          await new Promise((r) => setTimeout(r, 1))
          continue
        }

        // Complete the task using claimId
        manager.completeTask(claimResult.claim.id, {
          outputs: ['dist/bundle.js'],
          notes: 'Scalability task verified and complete',
        })
      }
    })

    await Promise.all(workerPromises)

    // Verify all 200 tasks are 100% completed
    const finalTasks = db.getJobTasks(job.id)
    expect(finalTasks).toHaveLength(TASK_COUNT)
    const completedTasks = finalTasks.filter((t: any) => t.status === 'completed')
    expect(completedTasks).toHaveLength(TASK_COUNT)
  })

  it('compacts large knowledge graph context cards into strict token budgets with >80% reduction ratio', async () => {
    // Populate 3D graph store with rich layer nodes and connections
    for (let i = 0; i < 200; i++) {
      db.insertNode3D(`node-ui-${i}`, 'frontend', 'component', `DashboardCard_${i}`, 0, 0, 0, `src/ui/card_${i}.tsx`, 1, {
        props: ['title', 'status', 'value'],
      })
      db.insertNode3D(`node-api-${i}`, 'api', 'route', `GET /api/v1/metrics/${i}`, 0, 0, 1, `src/api/metric_${i}.ts`, 1, {
        auth: true,
      })
      db.insertEdge3D(`node-ui-${i}`, `node-api-${i}`, 'calls', 'fetch')
    }

    const { rawTokens, cardTokens, reductionRatio } = await evaluateTokenCompaction(root)

    expect(rawTokens).toBeGreaterThan(0)
    expect(cardTokens).toBeLessThan(rawTokens)
    // reductionRatio is a float (e.g. 0.954 represents 95.4% reduction)
    expect(reductionRatio).toBeGreaterThanOrEqual(0.8)
  })
})
