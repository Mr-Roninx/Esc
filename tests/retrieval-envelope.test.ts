import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import {
  classifyTask,
  TaskAwareRetriever,
  JsonlStore,
  createStaticEvidence,
  fileHash,
} from '@esc/dictionary'

const TEST_ROOT = path.resolve(__dirname, '../.tmp-retrieval-test')

function cleanup(dir: string): void {
  if (fs.existsSync(dir)) {
    try {
      fs.rmSync(dir, { recursive: true, force: true })
    } catch {
      // ignore
    }
  }
}

describe('Phase 4: Task-Aware Hybrid Context Retrieval & Appendix B Envelope', () => {
  beforeEach(() => {
    cleanup(TEST_ROOT)
    fs.mkdirSync(path.join(TEST_ROOT, '.esc', 'graph'), { recursive: true })
    fs.mkdirSync(path.join(TEST_ROOT, 'src'), { recursive: true })
  })

  afterEach(() => {
    cleanup(TEST_ROOT)
  })

  it('classifies task requests accurately into appropriate task families', () => {
    expect(classifyTask('Fix login crash when JWT token expires').family).toBe('bug_fix')
    expect(classifyTask('Add POST endpoint for user reset password').family).toBe('api_change')
    expect(classifyTask('Update button styles and modal layout in checkout page').family).toBe('ui_change')
    expect(classifyTask('Add new column to prisma schema and run database migration').family).toBe('database_change')
    expect(classifyTask('Refactor auth service to decouple repository dependencies').family).toBe('refactor')
    expect(classifyTask('Write unit tests for payment processing with vitest mocks').family).toBe('test_work')
    expect(classifyTask('Update readme and API documentation guide').family).toBe('documentation')
    expect(classifyTask('hello world').family).toBe('unknown')
  })

  it('executes retrieval pipeline and formats the Appendix B response envelope with budget controls', () => {
    const store = new JsonlStore(TEST_ROOT)

    // Setup sample graph nodes
    const routeNode = {
      id: 'route:POST:/password-reset',
      kind: 'route' as const,
      method: 'POST',
      path: '/password-reset',
      handler: 'handleReset',
      source: 'parsed' as const,
    }
    store.upsertNode(routeNode)

    const fileNode = {
      id: 'file:src/auth.ts',
      kind: 'file' as const,
      path: 'src/auth.ts',
      language: 'typescript',
      hash: 'hash-auth',
      size: 500,
      purpose: { text: 'Handles auth and password resets', source: 'parsed' as const },
      exports: [],
      imports: [],
      importedBy: [],
      reads: [],
      writes: [],
      usecases: [],
      invariants: [],
      changeRisk: 'low',
      lastAnalyzed: new Date().toISOString(),
      source: 'parsed' as const,
    }
    store.upsertNode(fileNode)

    // Create file on disk matching hash
    const authPath = path.join(TEST_ROOT, 'src', 'auth.ts')
    fs.writeFileSync(authPath, 'export function handleReset() {}', 'utf-8')
    fileNode.hash = fileHash(authPath)
    store.upsertNode(fileNode)

    // Create edge with evidence
    store.upsertEdge({
      from: 'file:src/auth.ts',
      to: 'route:POST:/password-reset',
      kind: 'exposes',
      source: 'parsed',
      resolved: true,
      evidence: [
        createStaticEvidence({
          file: 'src/auth.ts',
          lineStart: 1,
          lineEnd: 5,
        }),
      ],
    })

    const retriever = new TaskAwareRetriever(TEST_ROOT, store)
    const envelope = retriever.retrieve('Add POST endpoint for /password-reset handler', {
      budget: 1500,
    })

    // Verify Appendix B schema structure
    expect(envelope.revision).toBeDefined()
    expect(envelope.task_type).toBe('api_change')
    expect(envelope.budget).toBeDefined()
    expect(envelope.budget.requested).toBe(1500)
    expect(envelope.budget.used).toBeGreaterThan(0)
    expect(typeof envelope.budget.truncated).toBe('boolean')

    expect(envelope.freshness).toBeDefined()
    expect(envelope.freshness.fresh).toBeGreaterThanOrEqual(1)
    expect(envelope.freshness.stale).toBe(0)

    expect(envelope.items.length).toBeGreaterThan(0)
    const firstItem = envelope.items[0]
    expect(firstItem.node_id).toBeDefined()
    expect(firstItem.rank).toBe(1)
    expect(firstItem.reason.length).toBeGreaterThan(0)
    expect(firstItem.provenance).toBe('parsed')
    expect(firstItem.verification).toBe('source_verified')

    expect(envelope.next_action).toBe('inspect_source')
  })

  it('detects stale cards and marks verification as stale in envelope', () => {
    const store = new JsonlStore(TEST_ROOT)

    // File node with intentionally out-of-sync hash
    const filePath = path.join(TEST_ROOT, 'src', 'stale.ts')
    fs.writeFileSync(filePath, 'console.log("new code on disk")', 'utf-8')

    store.upsertNode({
      id: 'file:src/stale.ts',
      kind: 'file',
      path: 'src/stale.ts',
      language: 'typescript',
      hash: 'outdated-hash-12345',
      size: 100,
      purpose: { text: 'Stale component', source: 'parsed' },
      exports: [],
      imports: [],
      importedBy: [],
      reads: [],
      writes: [],
      usecases: [],
      invariants: [],
      changeRisk: 'high',
      lastAnalyzed: new Date().toISOString(),
      source: 'parsed',
    })

    const retriever = new TaskAwareRetriever(TEST_ROOT, store)
    const envelope = retriever.retrieve('Fix stale component error in src/stale.ts')

    expect(envelope.freshness.stale).toBeGreaterThanOrEqual(1)
    const staleItem = envelope.items.find((i) => i.node_id === 'file:src/stale.ts')
    expect(staleItem).toBeDefined()
    expect(staleItem?.verification).toBe('stale')
  })
})
