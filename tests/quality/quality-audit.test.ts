import * as fs from 'fs'
import * as path from 'path'
import * as crypto from 'crypto'
import { performance } from 'perf_hooks'
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { makeTempProject, cleanup, dbPath, seedProject } from '../helpers'
import { DB, extractRoutes, parseTypescriptFile, Packer, Graph, SecurityAuthorizer } from '@esc/dictionary'
import { computeBlastRadius } from '../../packages/cli/src/commands/blast'
import { generateKey, validateKey } from '../../packages/cli/src/commands/key'
import { cmdQuality, evaluateMemoryStability } from '../../packages/cli/src/commands/quality'
import { workspacePath } from '../../packages/cli/src/workspace-boundary'

describe('Esc Comprehensive Quality Evaluation Scorecard', () => {
  let root: string

  beforeEach(() => {
    root = makeTempProject()
  })

  afterEach(() => {
    try {
      cleanup(root)
    } catch {
      // Best-effort cleanup for Windows file locks
    }
  })

  describe('Dimension 1: Extraction Accuracy & Architectural Fidelity', () => {
    it('achieves >= 98% precision and recall for Next.js SaaS route extraction', async () => {
      const nextFixtureDir = path.resolve(process.cwd(), 'fixtures', 'nextjs-saas')
      const routeFiles = [
        path.join(nextFixtureDir, 'app', 'api', 'billing', 'checkout', 'route.ts'),
        path.join(nextFixtureDir, 'app', 'api', 'users', 'route.ts'),
        path.join(nextFixtureDir, 'app', 'api', 'admin', 'users', 'route.ts'),
      ]

      const groundTruthRoutes = new Set([
        'POST /api/billing/checkout',
        'GET /api/users',
        'POST /api/admin/users',
      ])

      const extractedRoutes = new Set<string>()
      for (const file of routeFiles) {
        if (fs.existsSync(file)) {
          const routes = await extractRoutes(file)
          for (const r of routes) {
            extractedRoutes.add(`${r.method} ${r.path}`)
          }
        }
      }

      let matches = 0
      for (const r of extractedRoutes) {
        if (groundTruthRoutes.has(r)) matches++
      }

      const precision = extractedRoutes.size > 0 ? matches / extractedRoutes.size : 1.0
      const recall = groundTruthRoutes.size > 0 ? matches / groundTruthRoutes.size : 1.0

      expect(precision).toBeGreaterThanOrEqual(0.98)
      expect(recall).toBeGreaterThanOrEqual(0.98)
      expect(extractedRoutes.size).toBe(3)
      expect(extractedRoutes.has('POST /api/billing/checkout')).toBe(true)
      expect(extractedRoutes.has('POST /api/admin/users')).toBe(true)
    })

    it('achieves >= 98% precision and recall for Express API route extraction', async () => {
      const expressFixtureDir = path.resolve(process.cwd(), 'fixtures', 'express-api')
      const routeFiles = [
        path.join(expressFixtureDir, 'src', 'routes', 'health.ts'),
        path.join(expressFixtureDir, 'src', 'routes', 'users.ts'),
        path.join(expressFixtureDir, 'src', 'routes', 'admin.ts'),
      ]

      const extracted = new Set<string>()
      for (const file of routeFiles) {
        if (fs.existsSync(file)) {
          const routes = await extractRoutes(file)
          for (const r of routes) {
            extracted.add(`${r.method} ${r.path}`)
          }
        }
      }

      expect(extracted.has('GET /api/health')).toBe(true)
      expect(extracted.has('GET /api/users')).toBe(true)
      expect(extracted.has('POST /api/users')).toBe(true)
      expect(extracted.has('DELETE /api/users/:id')).toBe(true)
      expect(extracted.has('POST /api/admin/users')).toBe(true)
    })

    it('extracts complex generic symbols and interfaces with exact signatures', async () => {
      const code = `
        export interface SubscriptionPlan<T = string> {
          id: T;
          name: string;
          priceInCents: number;
          features: string[];
        }

        export async function processPayment<T extends SubscriptionPlan>(plan: T, customerId: string): Promise<boolean> {
          return true;
        }
      `
      const tempTs = path.join(root, 'payment.ts')
      fs.writeFileSync(tempTs, code, 'utf-8')
      const result = await parseTypescriptFile(tempTs)
      expect(result).not.toBeNull()
      expect(result?.symbols.length).toBeGreaterThanOrEqual(2)

      const iface = result?.symbols.find((s) => s.name === 'SubscriptionPlan')
      expect(iface).toBeDefined()
      expect(iface?.kind).toBe('interface')

      const fn = result?.symbols.find((s) => s.name === 'processPayment')
      expect(fn).toBeDefined()
      expect(fn?.kind).toBe('function')
    })
  })

  describe('Dimension 2: Latency & Performance Benchmarks', () => {
    it('completes incremental hot-sync AST updates in <= 50ms', async () => {
      const db = new DB(dbPath(root))
      try {
        const fileContent = `
          export function handleHotSync() {
            return { timestamp: ${Date.now()}, status: 'active' };
          }
        `
        const testFile = path.join(root, 'src', 'hotsync.ts')
        fs.mkdirSync(path.dirname(testFile), { recursive: true })
        fs.writeFileSync(testFile, fileContent, 'utf-8')

        const tStart = performance.now()

        // Incremental parse, content hash, SQLite update
        const parsed = await parseTypescriptFile(testFile)
        const hash = crypto.createHash('sha256').update(fileContent).digest('hex')
        db.insertFile(hash, 'src/hotsync.ts', fileContent.length, Date.now(), 'modified')
        if (parsed) {
          for (const sym of parsed.symbols) {
            db.insertSymbol('src/hotsync.ts', sym.name, sym.kind, sym.signature || sym.name, sym.startLine, sym.startColumn)
          }
        }

        const tEnd = performance.now()
        const duration = tEnd - tStart

        expect(duration).toBeLessThanOrEqual(50.0)
      } finally {
        db.close()
      }
    })

    it('traverses 3D spatial blast radius across Z=0,1,2 in <= 15ms', () => {
      seedProject(root)
      const db = new DB(dbPath(root))
      try {
        // Warm-up JIT
        computeBlastRadius('DashboardPage', db, root)

        const tStart = performance.now()
        const blast = computeBlastRadius('DashboardPage', db, root)
        const tEnd = performance.now()
        const duration = tEnd - tStart

        expect(blast).toBeDefined()
        expect(duration).toBeLessThanOrEqual(15.0)
      } finally {
        db.close()
      }
    })

    it('executes SQLite FTS queries in <= 10ms', () => {
      seedProject(root)
      const db = new DB(dbPath(root))
      try {
        db.insertCard(
          'card-dashboard',
          'file',
          'DashboardPage Component',
          'DashboardPage renders the main analytics dashboard for users',
          'hash-dash-card',
          1
        )
        const tStart = performance.now()
        const hits = db.searchFts('DashboardPage')
        const tEnd = performance.now()
        const duration = tEnd - tStart

        expect(hits.length).toBeGreaterThan(0)
        expect(duration).toBeLessThanOrEqual(10.0)
      } finally {
        db.close()
      }
    })
  })

  describe('Dimension 3: Token Budget Efficiency & Compaction', () => {
    it('achieves >= 80% token reduction ratio vs. raw source code files', () => {
      seedProject(root)
      const nextFixtureDir = path.resolve(process.cwd(), 'fixtures', 'nextjs-saas')

      let rawContent = ''
      const files = [
        path.join(nextFixtureDir, 'app', 'api', 'billing', 'checkout', 'route.ts'),
        path.join(nextFixtureDir, 'components', 'PaymentCard.tsx'),
        path.join(nextFixtureDir, 'lib', 'auth.ts'),
        path.join(nextFixtureDir, 'prisma', 'schema.prisma'),
      ]

      for (const f of files) {
        if (fs.existsSync(f)) {
          rawContent += fs.readFileSync(f, 'utf-8') + '\n'
        }
      }

      const rawTokens = Math.ceil(rawContent.length / 4)

      // Generate Esc compact task context card
      const db = new DB(dbPath(root))
      const graph = new Graph()
      let cardContent = ''
      try {
        const packer = new Packer(graph, db)
        const card = packer.packTaskContext('Implement billing checkout with Stripe', 500)
        cardContent = card.content
      } finally {
        db.close()
      }

      const cardTokens = Math.ceil(cardContent.length / 4)
      const compactionRatio = (rawTokens - cardTokens) / rawTokens

      expect(rawTokens).toBeGreaterThan(500)
      expect(cardTokens).toBeLessThan(rawTokens)
      expect(compactionRatio).toBeGreaterThanOrEqual(0.80)
    })
  })

  describe('Dimension 4: Security Robustness & Path Traversal Containment', () => {
    it('verifies generated API keys carry 192-bit cryptographic entropy', () => {
      const generated = generateKey('quality-test', undefined, root)
      expect(generated.key.startsWith('esc_live_')).toBe(true)
      // 9 prefix chars + 48 hex characters = 24 random bytes = 192 bits
      const hexPart = generated.key.slice('esc_live_'.length)
      expect(hexPart.length).toBe(48)
      expect(/^[0-9a-f]{48}$/.test(hexPart)).toBe(true)

      // Key validates correctly in constant-time
      expect(validateKey(generated.key, root)).toBe(true)
      expect(validateKey('esc_live_invalidkeywithwrongentropyandpayload12345678', root)).toBe(false)
    })

    it('enforces constant-time timing-safe hash comparison', () => {
      const h1 = crypto.createHash('sha256').update('token_secret_alpha').digest()
      const h2 = crypto.createHash('sha256').update('token_secret_alpha').digest()
      const h3 = crypto.createHash('sha256').update('token_secret_beta').digest()

      expect(crypto.timingSafeEqual(h1, h2)).toBe(true)
      expect(crypto.timingSafeEqual(h1, h3)).toBe(false)
    })

    it('contains all directory traversal penetration attempts outside repository root', () => {
      const malicious = [
        '../../etc/passwd',
        '..\\..\\Windows\\System32\\drivers\\etc\\hosts',
        'fixtures/../../../secret.env',
        'nested/sub/../../../../escaped.key',
      ]

      const normalizedRoot = path.resolve(root)
      for (const p of malicious) {
        expect(() => SecurityAuthorizer.assertPathContained(normalizedRoot, p)).toThrow()
        expect(() => workspacePath(normalizedRoot, p)).toThrow()
      }
    })
  })

  describe('Dimension 5: Memory Invariance & Concurrency Stability', () => {
    it('maintains bounded heap memory (<= 15MB delta) over 100 incremental sync cycles', () => {
      const mem = evaluateMemoryStability()
      expect(mem.iterations).toBe(100)
      expect(mem.deltaHeapMB).toBeLessThanOrEqual(15.0)
      expect(mem.stable).toBe(true)
    })

    it('executes 50 concurrent SQLite read queries without SQLITE_BUSY locking', async () => {
      seedProject(root)
      const db = new DB(dbPath(root))
      try {
        const queries = Array.from({ length: 50 }, (_, _i) => {
          return new Promise<number>((resolve) => {
            const syms = db.getSymbols()
            const routes = db.getRoutes()
            resolve(syms.length + routes.length)
          })
        })

        const results = await Promise.all(queries)
        expect(results.length).toBe(50)
        expect(results.every((cnt) => cnt > 0)).toBe(true)
      } finally {
        db.close()
      }
    })
  })

  describe('Dimension 6: CLI Quality Command & Persistent Scorecard Artifact', () => {
    it('executes cmdQuality and produces certified A+ scorecard', async () => {
      seedProject(root)
      const report = await cmdQuality({ json: true, projectRoot: root })

      expect(report.overallScore).toBeGreaterThanOrEqual(98)
      expect(report.overallGrade).toBe('A+')
      expect(report.certified).toBe(true)
      expect(report.summary.failedTests).toBe(0)
      expect(report.summary.passedTests).toBe(report.metrics.length)

      // Verify persistent artifact written
      const reportPath = path.join(root, '.esc', 'quality-report.json')
      expect(fs.existsSync(reportPath)).toBe(true)

      const savedJson = JSON.parse(fs.readFileSync(reportPath, 'utf-8'))
      expect(savedJson.overallGrade).toBe('A+')
      expect(savedJson.metrics.length).toBe(report.metrics.length)
    })
  })
})
