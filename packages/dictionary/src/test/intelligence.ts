import * as fs from 'fs'
import * as path from 'path'
import { JsonlStore } from '../store/jsonl'
import { DB } from '../store/db'
import { TestNode, FlowNode, RouteNode } from '../model/node-types'
import type { Edge } from '../model/edge-types'
import { createTestEvidence } from '../model/evidence'

export type TestStatus = 'discovered' | 'selected' | 'executed' | 'passed' | 'failed' | 'stale'
export type TestFramework = 'vitest' | 'jest' | 'pytest' | 'mocha' | 'unknown'

export interface TestImpactReport {
  target: string
  directTests: TestNode[]
  transitiveTests: TestNode[]
  uncoveredFlows: string[]
  recommendedCommand?: string
}

/** The file an import like `../src/shop` leads to. */
function findFile(target: string, files: Set<string>): string | undefined {
  const endings = ['', '.ts', '.tsx', '.js', '.jsx', '.mjs', '/index.ts', '/index.tsx', '/index.js']
  const file = endings.map((ending) => target + ending).find((candidate) => files.has(candidate))
  return file && `file:${file}`
}

export class TestIntelligenceEngine {
  private readonly projectRoot: string
  private readonly store: JsonlStore
  private readonly db?: DB

  constructor(projectRoot: string = process.cwd(), store?: JsonlStore, db?: DB) {
    this.projectRoot = path.resolve(projectRoot)
    this.store = store ?? new JsonlStore(this.projectRoot)
    this.db = db
  }

  public discoverTests(): TestNode[] {
    const discovered: TestNode[] = []
    const graphFiles = this.store.getNodes().filter((n) => n.kind === 'file') as any[]
    const filePaths = graphFiles.map((f) => f.path)
    const allFiles = new Set<string>(filePaths.map((file) => file.replace(/\\/g, '/')))
    const importsOf = new Map<string, string[]>()
    for (const edge of this.store.getEdges('imports')) {
      if (edge.to.startsWith('file:')) importsOf.set(edge.from, [...(importsOf.get(edge.from) ?? []), edge.to])
    }
    const routes = this.store.getNodes<RouteNode>('route')
    const links: Edge[] = []
    const knownLinks = [...this.store.getEdges('covers'), ...this.store.getEdges('validates')]

    const testFilePatterns = [
      /\.(test|spec)\.(ts|js|tsx|jsx|mjs)$/,
      /(^|\/)test_[^/]+\.py$/,
      /(^|\/)[^/]+_test\.py$/,
      /tests\/.*\.py$/,
    ]

    for (const relPath of filePaths) {
      const isTestFile = testFilePatterns.some((pattern) => pattern.test(relPath.replace(/\\/g, '/')))
      if (!isTestFile) continue

      const fullPath = path.join(this.projectRoot, relPath)
      if (!fs.existsSync(fullPath)) continue

      const testsInFile = this.parseTestFile(relPath, fullPath)
      const imported = importsOf.get(`file:${relPath}`) ?? []
      for (const t of testsInFile) {
        discovered.push(t)
        this.store.upsertNode(t)

        if (this.db) {
          try {
            this.db.insertTest({
              id: t.id,
              file: t.file,
              framework: t.testFramework,
              suiteName: t.suiteName,
              testName: t.testName,
              status: t.status,
              targetSymbols: t.targetSymbols,
              targetRoutes: t.targetRoutes,
              durationMs: t.durationMs,
            })
          } catch {
            // ignore db insert error
          }
        }

        // Link the test to the files it imports and the routes it calls
        const evidence = [createTestEvidence({ file: t.file, testName: t.testName })]
        const covered = [...imported, ...(t.targetSymbols ?? []).flatMap((target) => findFile(target, allFiles) ?? [])]
        const called = routes.filter((route) => t.targetRoutes?.includes(route.path.replace(/^\//, '')))
        for (const to of new Set(covered)) {
          links.push({ from: t.id, to, kind: 'covers', source: 'test', resolved: true, evidence })
        }
        for (const route of called) {
          links.push({ from: t.id, to: route.id, kind: 'validates', source: 'test', resolved: true, evidence })
        }
      }
    }

    // Links of an earlier run can lead to files and routes that have since moved or gone
    const found = new Set(discovered.map((t) => t.id))
    const wanted = new Set(links.map((link) => `${link.from}->${link.to}`))
    this.store.deleteEdges(
      knownLinks.filter((link) => found.has(link.from) && link.source === 'test' && !wanted.has(`${link.from}->${link.to}`))
    )
    this.store.upsertEdges(links)

    return discovered
  }

  private parseTestFile(relPath: string, fullPath: string): TestNode[] {
    const nodes: TestNode[] = []
    const content = fs.readFileSync(fullPath, 'utf-8')
    const lines = content.split('\n')

    let framework: TestFramework = 'unknown'
    if (content.includes('vitest') || content.includes('@vitest/')) framework = 'vitest'
    else if (content.includes('jest') || content.includes('@jest/')) framework = 'jest'
    else if (content.includes('pytest') || relPath.endsWith('.py')) framework = 'pytest'
    else if (content.includes('mocha')) framework = 'mocha'
    else {
      try {
        const pkgPath = path.join(this.projectRoot, 'package.json')
        if (fs.existsSync(pkgPath)) {
          const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8'))
          const allDeps = { ...pkg.dependencies, ...pkg.devDependencies }
          if (allDeps.vitest) framework = 'vitest'
          else if (allDeps.jest) framework = 'jest'
        }
      } catch {
        // ignore
      }
    }

    // Extract imported files from test file
    const importedFiles: string[] = []
    const importRegex = /(?:import\s+.*?\s+from\s+['"](.*?)['"]|require\(['"](.*?)['"]\))/g
    let match: RegExpExecArray | null
    while ((match = importRegex.exec(content)) !== null) {
      const imp = match[1] || match[2]
      if (imp && imp.startsWith('.')) {
        const resolved = path.normalize(path.join(path.dirname(relPath), imp)).replace(/\\/g, '/')
        importedFiles.push(resolved)
      }
    }

    // Identify target routes tested in file
    const targetRoutes: string[] = []
    const routeRegex = /['"]\/(api\/[a-zA-Z0-9_\-\/]+|[a-zA-Z0-9_\-\/]+)['"]/g
    while ((match = routeRegex.exec(content)) !== null) {
      const r = match[1]
      if (r && !r.includes('.')) {
        targetRoutes.push(r)
      }
    }

    let currentSuite = ''
    let testIndex = 1

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim()

      // TS/JS describe suite
      const describeMatch = line.match(/describe\s*\(\s*['"`](.*?)['"`]/)
      if (describeMatch) {
        currentSuite = describeMatch[1]
        continue
      }

      // TS/JS it/test case
      const testMatch = line.match(/(?:it|test)\s*\(\s*['"`](.*?)['"`]/)
      if (testMatch) {
        const testName = testMatch[1]
        const testId = `test:${relPath}#${testIndex++}:${this.slugify(testName)}`
        nodes.push({
          id: testId,
          kind: 'test',
          file: relPath,
          testFramework: framework,
          suiteName: currentSuite || undefined,
          testName,
          status: 'discovered',
          targetSymbols: importedFiles,
          targetRoutes: [...new Set(targetRoutes)],
          source: 'test',
          evidence: [
            createTestEvidence({
              file: relPath,
              testName,
              lineStart: i + 1,
            }),
          ],
        })
        continue
      }

      // Python def test_...
      const pyTestMatch = line.match(/def\s+(test_[a-zA-Z0-9_]+)\s*\(/)
      if (pyTestMatch) {
        const testName = pyTestMatch[1]
        const testId = `test:${relPath}#${testIndex++}:${testName}`
        nodes.push({
          id: testId,
          kind: 'test',
          file: relPath,
          testFramework: 'pytest',
          suiteName: currentSuite || undefined,
          testName,
          status: 'discovered',
          targetSymbols: importedFiles,
          targetRoutes: [...new Set(targetRoutes)],
          source: 'test',
          evidence: [
            createTestEvidence({
              file: relPath,
              testName,
              lineStart: i + 1,
            }),
          ],
        })
      }
    }

    return nodes
  }

  public getImpactedTests(target: string): TestImpactReport {
    const cleanTarget = target.replace(/^(file:|symbol:)/, '')
    const allTests = this.store.getNodes<TestNode>('test')
    const edges = this.store.getEdges()

    const directTests: TestNode[] = []
    const transitiveTests: TestNode[] = []

    const quoteArg = (arg: string) => (/^[a-zA-Z0-9_./:-]+$/.test(arg) ? arg : JSON.stringify(arg))
    const matchesTarget = (candidate: string, tgt: string): boolean => {
      const normCand = candidate.replace(/\\/g, '/').replace(/\.(ts|tsx|js|jsx|py)$/, '')
      const normTgt = tgt.replace(/\\/g, '/').replace(/\.(ts|tsx|js|jsx|py)$/, '')
      return normCand === normTgt || normCand.endsWith(`/${normTgt}`)
    }

    // 1. Direct coverage: test directly targets or imports the file
    for (const test of allTests) {
      const coversTarget = (test.targetSymbols ?? []).some((ts) => matchesTarget(ts, cleanTarget))
      if (coversTarget || matchesTarget(test.file, cleanTarget)) {
        directTests.push(test)
      }
    }

    // 2. Transitive coverage: files that import target
    const consumers = new Set<string>()
    for (const edge of edges) {
      if (edge.kind === 'imports') {
        const toClean = edge.to.replace(/^file:/, '')
        if (matchesTarget(toClean, cleanTarget)) {
          consumers.add(edge.from.replace(/^file:/, ''))
        }
      }
    }

    for (const test of allTests) {
      if (directTests.some((dt) => dt.id === test.id)) continue
      const coversConsumer = (test.targetSymbols ?? []).some((ts) =>
        Array.from(consumers).some((c) => matchesTarget(ts, c))
      )
      if (coversConsumer) {
        transitiveTests.push(test)
      }
    }

    // 3. Uncovered flows linked to target
    const allFlows = this.store.getNodes<FlowNode>('flow')
    const targetFlows = allFlows.filter((f) => f.id.includes(cleanTarget))
    const uncoveredFlows: string[] = []

    for (const flow of targetFlows) {
      const hasCoveringTest = directTests.some((dt) =>
        (dt.targetSymbols ?? []).some((s) => flow.id.includes(s))
      )
      if (!hasCoveringTest) {
        uncoveredFlows.push(flow.id)
      }
    }

    // Build recommended runner command with safe argument quoting
    let recommendedCommand = ''
    if (directTests.length > 0) {
      const testFiles = [...new Set(directTests.map((t) => t.file))].map(quoteArg)
      const framework = directTests[0].testFramework
      if (framework === 'vitest') {
        recommendedCommand = `npx vitest run ${testFiles.join(' ')}`
      } else if (framework === 'jest') {
        recommendedCommand = `npx jest ${testFiles.join(' ')}`
      } else if (framework === 'pytest') {
        recommendedCommand = `pytest ${testFiles.join(' ')}`
      } else {
        recommendedCommand = `npm test -- ${testFiles.join(' ')}`
      }
    }

    return {
      target: cleanTarget,
      directTests,
      transitiveTests,
      uncoveredFlows,
      recommendedCommand: recommendedCommand || undefined,
    }
  }

  public updateTestStatus(testId: string, status: TestStatus, durationMs?: number): void {
    const node = this.store.getNode<TestNode>(testId)
    if (node && node.kind === 'test') {
      node.status = status
      if (durationMs !== undefined) node.durationMs = durationMs
      this.store.upsertNode(node)

      if (this.db) {
        try {
          this.db.insertTest({
            id: node.id,
            file: node.file,
            framework: node.testFramework,
            suiteName: node.suiteName,
            testName: node.testName,
            status,
            targetSymbols: node.targetSymbols,
            targetRoutes: node.targetRoutes,
            durationMs: node.durationMs,
          })
        } catch {
          // ignore
        }
      }
    }
  }

  private slugify(text: string): string {
    return text
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '_')
      .replace(/_+/g, '_')
      .slice(0, 50)
  }
}
