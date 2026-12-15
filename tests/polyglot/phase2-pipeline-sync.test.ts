import * as fs from 'fs'
import * as path from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  AdapterRegistry,
  AgentBridge,
  ChangeJournal,
  DB,
  extractLogicFlows,
  GraphTransactionService,
  JsonlStore,
  parsePythonFile,
  parseTypescriptFile,
  Pipeline,
  Scanner,
} from '../../packages/dictionary/src'
import { cleanup, dbPath, makeTempProject } from '../helpers'

describe('Phase 2 Pipeline, Parser, Adapter & Sync Hardening', () => {
  let root: string | undefined

  afterEach(() => {
    if (root) cleanup(root)
    root = undefined
  })

  it('parses Python methods vs top-level functions accurately and captures multiple calls per line', async () => {
    root = makeTempProject()
    const pyPath = path.join(root, 'service.py')
    fs.writeFileSync(
      pyPath,
      [
        'class BillingService:',
        '    def charge(self, amount):',
        '        validate(amount) and log_event(amount)',
        '',
        'def top_level_helper():',
        '    return compute()',
      ].join('\n'),
      'utf-8'
    )

    const parsed = await parsePythonFile(pyPath)
    expect(parsed).not.toBeNull()
    const methodSym = parsed!.symbols.find((s) => s.name === 'BillingService.charge')
    const helperSym = parsed!.symbols.find((s) => s.name === 'top_level_helper')
    expect(methodSym?.kind).toBe('method')
    expect(helperSym?.kind).toBe('function')
    expect(parsed!.calls.map((c) => c.callee)).toEqual(
      expect.arrayContaining(['validate', 'log_event', 'compute'])
    )
  })

  it('parses JSX, arrow-function calls, export const/class, and nested logic flows', async () => {
    root = makeTempProject()
    const jsxPath = path.join(root, 'Widget.tsx')
    fs.writeFileSync(
      jsxPath,
      [
        'export class Helper {}',
        'export const runFlow = (ok: boolean) => {',
        '  helperCall()',
        '  try {',
        '    if (ok) {',
        '      fetch("/api/run")',
        '      return true',
        '    }',
        '  } catch (e) {',
        '    return false',
        '  }',
        '}',
      ].join('\n'),
      'utf-8'
    )

    const parsed = await parseTypescriptFile(jsxPath)
    expect(parsed?.exports.map((e) => e.exportedName)).toEqual(
      expect.arrayContaining(['Helper', 'runFlow'])
    )
    expect(parsed?.calls?.some((c) => c.caller === 'runFlow' && c.callee === 'helperCall')).toBe(true)

    const flows = await extractLogicFlows(jsxPath)
    expect(flows).toHaveLength(1)
    expect(flows[0].steps.some((s) => s.label.includes('fetch("/api/run")'))).toBe(true)
    expect(flows[0].steps.some((s) => s.label.includes('Return Outcome: false'))).toBe(true)
  })

  it('extracts OpenAPI YAML, 4-space Docker Compose, and uses observed_by edges', async () => {
    root = makeTempProject()
    const registry = new AdapterRegistry()

    const openapiYaml = [
      'openapi: 3.0.0',
      'info:',
      '  title: Payments API',
      '  version: 1.2.0',
      'paths:',
      '  /v1/pay:',
      '    post:',
      '      summary: Pay',
    ].join('\n')
    const resApi = await registry.extract(
      { filePath: 'openapi.yaml', extension: '.yaml', size: openapiYaml.length, content: openapiYaml },
      { projectRoot: root }
    )
    expect(resApi.nodes.some((n) => n.id === 'endpoint:POST:/v1/pay')).toBe(true)

    const composeYaml = [
      'services:',
      '    api:',
      '        image: node:24',
      '    worker:',
      '        image: node:24',
    ].join('\n')
    const resCompose = await registry.extract(
      { filePath: 'docker-compose.yml', extension: '.yml', size: composeYaml.length, content: composeYaml },
      { projectRoot: root }
    )
    expect(resCompose.nodes.map((n) => n.id)).toEqual(
      expect.arrayContaining(['workload:docker-compose#api', 'workload:docker-compose#worker'])
    )

    const obs = await registry.observeRuntime(
      {
        domain: 'contracts',
        environment: 'production',
        timestamp: new Date().toISOString(),
        source: 'gateway',
        payload: { method: 'POST', path: '/v1/pay', statusCode: 200 },
      },
      { projectRoot: root }
    )
    expect(obs.edges[0].kind).toBe('observed_by')
  })

  it('populates SQLite DB from Pipeline and prevents scoped Scanner from deleting out-of-scope files', async () => {
    root = makeTempProject()
    fs.mkdirSync(path.join(root, 'src', 'a'), { recursive: true })
    fs.mkdirSync(path.join(root, 'src', 'b'), { recursive: true })
    fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'sync-db-test' }))
    fs.writeFileSync(path.join(root, 'src', 'a', 'one.ts'), 'export function one() { return 1 }\n')
    fs.writeFileSync(path.join(root, 'src', 'b', 'two.ts'), 'export function two() { return 2 }\n')

    const pipeline = new Pipeline({ projectRoot: root, fullScan: true, noLlm: true })
    await pipeline.run()
    pipeline.close()

    const db = new DB(dbPath(root))
    try {
      expect(db.getFiles().size).toBeGreaterThanOrEqual(2)
      expect(db.getSymbols().some((s) => s.name === 'one')).toBe(true)
    } finally {
      db.close()
    }

    const scopedScanner = new Scanner(root, 4, 'src/a')
    const existing = new Map<string, { hash: string }>([
      ['src/a/one.ts', { hash: 'old' }],
      ['src/b/two.ts', { hash: 'keep-me' }],
    ])
    const scanRes = scopedScanner.scan(existing)
    expect(scanRes.deleted).not.toContain('src/b/two.ts')
  })

  it('marks create+delete in ChangeJournal as ignored and enforces AgentBridge capabilities & token budget', async () => {
    root = makeTempProject()
    const journal = new ChangeJournal({ projectRoot: root, debounceMs: 500 })
    journal.append({ path: 'src/temp.ts', type: 'create', fileHash: 'h1' })
    journal.append({ path: 'src/temp.ts', type: 'delete' })
    expect(journal.getPending()).toHaveLength(0)
    journal.close()

    const store = new JsonlStore(root)
    const tx = new GraphTransactionService(root, store)
    const bridge = new AgentBridge({ projectRoot: root, transactionService: tx, maxAssessmentTokens: 10 })
    const session = bridge.register({
      agentId: 'agent-ro',
      repoId: 'repo',
      worktreeId: 'wt',
      capabilities: ['assessment.pull'],
    })

    const req = bridge.queueRequest({
      changeSetId: 'cs-1',
      source: { path: 'src/a.ts', fileHash: 'fp-1', mtimeMs: Date.now(), sizeBytes: 10 },
      reason: 'checkpoint',
      diffSummary: 'Added a.ts',
      evidenceRefs: ['file:src/a.ts'],
    })

    await expect(
      bridge.submit(
        {
          requestId: req.requestId,
          changeSetId: 'cs-1',
          agentSessionId: session.sessionId,
          sourceFingerprint: 'fp-1',
          behaviorSummary: 'This summary has way more than forty characters so it exceeds 10 tokens.',
        },
        'op-cap-fail'
      )
    ).rejects.toThrow(/SECURITY_VIOLATION/)
  })
})
