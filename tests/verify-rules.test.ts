import * as fs from 'fs'
import * as path from 'path'
import * as crypto from 'crypto'
import { afterEach, describe, expect, it } from 'vitest'
import {
  JsonlStore,
  Verifier,
  RulesChecker,
  createAgentProtocol,
  FileNode,
} from '@esc/dictionary'
import { cleanup, makeTempProject } from './helpers'

describe('Verifier, RulesChecker, and CompletionGate', () => {
  let root: string | undefined

  afterEach(() => {
    if (root) cleanup(root)
    root = undefined
  })

  it('detects dangling edges and stale cards with Verifier', () => {
    root = makeTempProject()
    const store = new JsonlStore(root)

    // Create a real file on disk
    fs.mkdirSync(path.join(root, 'src'), { recursive: true })
    const filePath = path.join(root, 'src', 'app.ts')
    fs.writeFileSync(filePath, 'export const x = 1\n', 'utf-8')

    // Upsert file node with matching hash
    const realHash = crypto.createHash('sha256').update('export const x = 1\n').digest('hex')

    const fileNode: FileNode = {
      id: 'file:src/app.ts',
      kind: 'file',
      path: 'src/app.ts',
      language: 'typescript',
      hash: realHash,
      size: 19,
      purpose: { text: 'App entry', source: 'parsed' },
      exports: [],
      imports: [],
      importedBy: [],
      reads: [],
      writes: [],
      usecases: [],
      invariants: [],
      changeRisk: 'LOW',
      lastAnalyzed: new Date().toISOString(),
      source: 'parsed',
    }
    store.upsertNode(fileNode)

    // Upsert dangling edge pointing to non-existent node
    store.upsertEdge({
      from: 'file:src/app.ts',
      to: 'symbol:missing#fn',
      kind: 'calls',
      source: 'parsed',
      resolved: true,
    })

    const verifier = new Verifier(root, store)
    const violations1 = verifier.verify()

    expect(violations1.some((v) => v.type === 'dangling-edge-target')).toBe(true)

    // Now modify the file on disk without re-indexing
    fs.writeFileSync(filePath, 'export const x = 99999\n', 'utf-8')
    const violations2 = verifier.verify()
    expect(violations2.some((v) => v.type === 'stale-card')).toBe(true)
  })

  it('detects hardcoded secrets and unauthenticated admin routes with RulesChecker', () => {
    root = makeTempProject()
    const store = new JsonlStore(root)

    // 1. Add an admin route with no auth
    store.upsertNode({
      id: 'route:DELETE:/api/admin/purge',
      kind: 'route',
      method: 'DELETE',
      path: '/api/admin/purge',
      handler: 'purgeAllData',
      source: 'parsed',
    })

    store.upsertNode({
      id: 'route:POST:/api/admin/users',
      kind: 'route',
      method: 'POST',
      path: '/api/admin/users',
      handler: 'createAdminUser',
      auth: 'role-checked',
      source: 'parsed',
    })

    // 2. Add a file with a hardcoded secret
    fs.mkdirSync(path.join(root, 'src'), { recursive: true })
    const secFile = path.join(root, 'src', 'config.ts')
    fs.writeFileSync(secFile, `export const apiKey = "AKIA1234567890EXAMPLE"\n`, 'utf-8')

    store.upsertNode({
      id: 'file:src/config.ts',
      kind: 'file',
      path: 'src/config.ts',
      language: 'typescript',
      hash: 'h',
      size: 50,
      purpose: { text: 'Config', source: 'parsed' },
      exports: [],
      imports: [],
      importedBy: [],
      reads: [],
      writes: [],
      usecases: [],
      invariants: [],
      changeRisk: 'LOW',
      lastAnalyzed: new Date().toISOString(),
      source: 'parsed',
    })

    const checker = new RulesChecker(root, store)
    const violations = checker.check()

    expect(violations.some((v) => v.rule === 'auth-required')).toBe(true)
    expect(
      violations.some((v) => v.evidence === 'route:POST:/api/admin/users')
    ).toBe(false)
    expect(violations.some((v) => v.rule === 'no-hardcoded-secrets')).toBe(true)
  })

  it('blocks completionGate when touched files have unsynced modifications', () => {
    root = makeTempProject()
    const store = new JsonlStore(root)

    fs.mkdirSync(path.join(root, 'src'), { recursive: true })
    const testFile = path.join(root, 'src', 'worker.ts')
    fs.writeFileSync(testFile, 'export function work() {}\n', 'utf-8')

    const hash = crypto.createHash('sha256').update('export function work() {}\n').digest('hex')

    store.upsertNode({
      id: 'file:src/worker.ts',
      kind: 'file',
      path: 'src/worker.ts',
      language: 'typescript',
      hash,
      size: 25,
      purpose: { text: 'Worker', source: 'parsed' },
      exports: [],
      imports: [],
      importedBy: [],
      reads: [],
      writes: [],
      usecases: [],
      invariants: [],
      changeRisk: 'LOW',
      lastAnalyzed: new Date().toISOString(),
      source: 'parsed',
    })

    const protocol = createAgentProtocol(root)
    protocol.orient('Fix worker concurrency bug')
    protocol.plan(['src/worker.ts'])
    protocol.implement('src/worker.ts', 'Added mutex lock')

    // Gate should pass initially since disk matches graph
    const gate1 = protocol.completionGate()
    expect(gate1.ok).toBe(true)

    // Now agent edits file on disk but hasn't synced
    fs.writeFileSync(testFile, 'export function work() { /* modified */ }\n', 'utf-8')

    const gate2 = protocol.completionGate()
    expect(gate2.ok).toBe(false)
    if (!gate2.ok) {
      expect(gate2.reason).toContain('uncommitted changes on disk')
    }
  })
})
