import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import { TestIntelligenceEngine, AgentProtocol, JsonlStore, fileHash } from '@esc/dictionary'

const TEST_ROOT = path.resolve(__dirname, '../.tmp-test-intelligence')

function cleanup(dir: string): void {
  if (fs.existsSync(dir)) {
    try {
      fs.rmSync(dir, { recursive: true, force: true })
    } catch {
      // ignore
    }
  }
}

describe('Phase 3: Test Intelligence & 10-Step Completion Gate', () => {
  beforeEach(() => {
    cleanup(TEST_ROOT)
    fs.mkdirSync(path.join(TEST_ROOT, '.esc', 'graph'), { recursive: true })
    fs.mkdirSync(path.join(TEST_ROOT, '.esc', 'tasks'), { recursive: true })
    fs.mkdirSync(path.join(TEST_ROOT, 'src'), { recursive: true })
    fs.mkdirSync(path.join(TEST_ROOT, 'tests'), { recursive: true })
  })

  afterEach(() => {
    cleanup(TEST_ROOT)
  })

  it('discovers test suites, test cases, and imported targets across test files', () => {
    const store = new JsonlStore(TEST_ROOT)

    // Register source file in graph
    store.upsertNode({
      id: 'file:src/auth.ts',
      kind: 'file',
      path: 'src/auth.ts',
      language: 'typescript',
      hash: 'auth-hash-1',
      size: 100,
      purpose: { text: 'Authentication handler', source: 'parsed' },
      exports: [],
      imports: [],
      importedBy: [],
      reads: [],
      writes: [],
      usecases: [],
      invariants: [],
      changeRisk: 'low',
      lastAnalyzed: new Date().toISOString(),
      source: 'parsed',
    })

    // Register test file in graph
    store.upsertNode({
      id: 'file:tests/auth.test.ts',
      kind: 'file',
      path: 'tests/auth.test.ts',
      language: 'typescript',
      hash: 'test-hash-1',
      size: 200,
      purpose: { text: 'Auth unit tests', source: 'parsed' },
      exports: [],
      imports: ['./src/auth'],
      importedBy: [],
      reads: [],
      writes: [],
      usecases: [],
      invariants: [],
      changeRisk: 'low',
      lastAnalyzed: new Date().toISOString(),
      source: 'parsed',
    })

    // Create real test file on disk
    fs.writeFileSync(
      path.join(TEST_ROOT, 'tests', 'auth.test.ts'),
      `import { describe, it, expect } from 'vitest'
import { login } from '../src/auth'
describe('Auth Service', () => {
  it('should authenticate valid credentials', () => {
    expect(true).toBe(true)
  })
  it('should reject invalid password', () => {
    expect(false).toBe(false)
  })
})`,
      'utf-8'
    )

    const engine = new TestIntelligenceEngine(TEST_ROOT, store)
    const discovered = engine.discoverTests()

    expect(discovered).toHaveLength(2)
    expect(discovered[0].testFramework).toBe('vitest')
    expect(discovered[0].suiteName).toBe('Auth Service')
    expect(discovered[0].testName).toBe('should authenticate valid credentials')
    expect(discovered[0].status).toBe('discovered')

    // Test Impact Analysis
    const impact = engine.getImpactedTests('src/auth.ts')
    expect(impact.directTests).toHaveLength(2)
    expect(impact.recommendedCommand).toContain('vitest run tests/auth.test.ts')
  })

  it('enforces the 10-step completion policy gate on tasks', () => {
    const store = new JsonlStore(TEST_ROOT)

    // Create and register file
    const srcPath = path.join(TEST_ROOT, 'src', 'calc.ts')
    fs.writeFileSync(srcPath, 'export function add(a: number, b: number) { return a + b }', 'utf-8')

    store.upsertNode({
      id: 'file:src/calc.ts',
      kind: 'file',
      path: 'src/calc.ts',
      language: 'typescript',
      hash: 'stale-hash', // Intentionally stale hash to verify Step 2 check
      size: 50,
      purpose: { text: 'Math', source: 'parsed' },
      exports: [],
      imports: [],
      importedBy: [],
      reads: [],
      writes: [],
      usecases: [],
      invariants: [],
      changeRisk: 'low',
      lastAnalyzed: new Date().toISOString(),
      source: 'parsed',
    })

    const protocol = new AgentProtocol(TEST_ROOT)

    // Open task
    protocol.orient('Implement calculator operations')
    const task = protocol.getOpenTask()!
    task.touchedFiles = ['src/calc.ts']
    task.openQuestions = ['What about negative numbers?'] // Unresolved question
    const safeName = task.id.replace(/[^a-zA-Z0-9_-]/g, '_') + '.json'
    fs.writeFileSync(path.join(TEST_ROOT, '.esc', 'tasks', safeName), JSON.stringify(task, null, 2))

    // First check: Should fail at Step 2 due to hash mismatch
    const gate1 = protocol.completionGate()
    expect(gate1.ok).toBe(false)
    if (!gate1.ok) {
      expect(gate1.failingStep).toBe(2)
      expect(gate1.reason).toContain('uncommitted changes on disk')
    }

    // Fix Step 2: sync hash in store
    const currentHash = fileHash(srcPath)
    const node = store.getNode<any>('file:src/calc.ts')
    node.hash = currentHash
    store.upsertNode(node)

    // Second check: Should fail at Step 8 due to open question
    const gate2 = protocol.completionGate()
    expect(gate2.ok).toBe(false)
    if (!gate2.ok) {
      expect(gate2.failingStep).toBe(8)
      expect(gate2.reason).toContain('unresolved open questions')
    }

    // Resolve open question
    task.openQuestions = []
    task.decisions = ['Allow all negative numbers']
    fs.writeFileSync(path.join(TEST_ROOT, '.esc', 'tasks', safeName), JSON.stringify(task, null, 2))

    // Third check: Should pass all 10 steps!
    const gate3 = protocol.completionGate()
    expect(gate3.ok).toBe(true)
    if (gate3.ok) {
      expect(gate3.checks).toHaveLength(10)
      for (const check of gate3.checks) {
        expect(check.passed).toBe(true)
      }
    }
  })
})
