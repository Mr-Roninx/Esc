import * as fs from 'fs'
import * as path from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  Pipeline,
  JsonlStore,
  FileNode,
  ProjectNode,
  ExternalNode,
  RouteNode,
  DatastoreNode,
  ConfigNode,
  ViewRenderer,
} from '@esc/dictionary'
import { cleanup, makeTempProject } from './helpers'

describe('Pipeline end-to-end integration', () => {
  let root: string | undefined

  afterEach(() => {
    if (root) cleanup(root)
    root = undefined
  })

  it('scans manifests, parses TS/Python/Prisma, links and enriches project', async () => {
    root = makeTempProject()

    // 1. Setup manifest package.json
    fs.writeFileSync(
      path.join(root, 'package.json'),
      JSON.stringify({
        name: 'test-app',
        main: 'src/index.ts',
        dependencies: {
          express: '^4.18.2',
          zod: '^3.22.0',
        },
      }),
      'utf-8'
    )

    // 2. Setup tsconfig.json with path alias
    fs.writeFileSync(
      path.join(root, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: {
          paths: {
            '@/*': ['./src/*'],
          },
        },
      }),
      'utf-8'
    )

    // 3. Create TS files with routes, env vars, imports, and logic flow
    fs.mkdirSync(path.join(root, 'src'), { recursive: true })
    fs.writeFileSync(
      path.join(root, 'src', 'utils.ts'),
      `export function formatName(name: string): string {
  return name.trim().toUpperCase()
}
`,
      'utf-8'
    )

    fs.writeFileSync(
      path.join(root, 'src', 'index.ts'),
      `import { formatName } from '@/utils'
import express from 'express'

const app = express()
const apiKey = process.env.API_KEY

app.get('/api/users', (req, res) => {
  if (!req.headers.authorization) {
    return res.status(401).send('Unauthorized')
  }
  return res.json({ name: formatName('alice') })
})

export const server = app
`,
      'utf-8'
    )

    fs.writeFileSync(
      path.join(root, 'src', 'admin.ts'),
      `router.post('/api/admin/users', requireAuth, requireRole('admin'), createAdminUser)\n`,
      'utf-8'
    )

    // 4. Create Prisma schema
    fs.mkdirSync(path.join(root, 'prisma'), { recursive: true })
    fs.writeFileSync(
      path.join(root, 'prisma', 'schema.prisma'),
      `model Account {
  id String @id
  tenantId String
  name String
}
`,
      'utf-8'
    )

    // 5. Create Python file with FastAPI route and SQLAlchemy model
    fs.writeFileSync(
      path.join(root, 'src', 'backend.py'),
      `from fastapi import FastAPI

app = FastAPI()

class Product(Base):
    __tablename__ = "products"
    id = Column(Integer, primary_key=True)

@app.get("/api/products")
def get_products():
    return [{"id": 1, "name": "gadget"}]
`,
      'utf-8'
    )

    const pipeline = new Pipeline({
      projectRoot: root,
      noLlm: true,
      fullScan: true,
    })

    const result = await pipeline.run()
    pipeline.close()

    expect(result.stages.map((s) => s.stage)).toEqual(['scan', 'parse', 'link', 'enrich', 'validate'])
    expect(result.stats.filesIndexed).toBeGreaterThanOrEqual(4)

    const store = new JsonlStore(root)

    // Check ProjectNode
    const projects = store.getNodes<ProjectNode>('project')
    expect(projects.length).toBe(1)
    expect(projects[0].name).toBe('test-app')

    // Check ExternalNodes
    const externals = store.getNodes<ExternalNode>('external')
    expect(externals.map((e) => e.name)).toEqual(expect.arrayContaining(['express', 'zod']))

    // Check Routes (TS route and Python route)
    const routes = store.getNodes<RouteNode>('route')
    expect(routes.map((r) => `${r.method} ${r.path}`)).toEqual(
      expect.arrayContaining([
        'GET /api/users',
        'GET /api/products',
        'POST /api/admin/users',
      ])
    )
    expect(routes.find((r) => r.path === '/api/admin/users')?.auth).toBe('role-checked')

    // Check Datastores (Prisma and Python SQLAlchemy)
    const datastores = store.getNodes<DatastoreNode>('datastore')
    expect(datastores.map((d) => d.name)).toEqual(expect.arrayContaining(['Account', 'Product']))

    // Check ConfigNodes
    const configs = store.getNodes<ConfigNode>('config')
    expect(configs.map((c) => c.name)).toEqual(expect.arrayContaining(['API_KEY']))

    // Check Imports edge resolved via path alias
    const importEdges = store.getEdges('imports')
    expect(importEdges.some((e) => e.from.includes('index.ts') && e.to.includes('utils.ts'))).toBe(true)

    // Check Flow and Usecase synthesis
    const flows = store.getNodes('flow')
    expect(flows.length).toBeGreaterThan(0)
    const usecases = store.getNodes('usecase')
    expect(usecases.length).toBeGreaterThan(0)
  })

  it('detects file moves and preserves node metadata', async () => {
    root = makeTempProject()
    fs.mkdirSync(path.join(root, 'src'), { recursive: true })
    const origPath = path.join(root, 'src', 'original.ts')
    fs.writeFileSync(origPath, `export const SECRET = 42\nexport function compute() { return SECRET * 2 }\n`, 'utf-8')

    const pipeline1 = new Pipeline({ projectRoot: root, noLlm: true })
    await pipeline1.run()
    pipeline1.close()

    const store = new JsonlStore(root)
    const nodeBefore = store.getNode<FileNode>('file:src/original.ts')
    expect(nodeBefore).toBeDefined()
    // Inject a special invariant
    nodeBefore!.invariants = ['custom-invariant-1']
    store.upsertNode(nodeBefore!)

    // Move file: delete original.ts and create moved.ts with identical basename or content
    fs.unlinkSync(origPath)
    fs.writeFileSync(path.join(root, 'src', 'original_renamed.ts'), `export const SECRET = 42\nexport function compute() { return SECRET * 2 }\n`, 'utf-8')

    // Note: our move detection checks basename or line similarity
    // Let's create with same base name in another subfolder or same line similarity
    fs.mkdirSync(path.join(root, 'src', 'sub'), { recursive: true })
    fs.writeFileSync(path.join(root, 'src', 'sub', 'original.ts'), `export const SECRET = 42\nexport function compute() { return SECRET * 2 }\n`, 'utf-8')

    const pipeline2 = new Pipeline({ projectRoot: root, noLlm: true })
    await pipeline2.run()
    pipeline2.close()

    const movedNode = store.getNode<FileNode>('file:src/sub/original.ts')
    expect(movedNode).toBeDefined()
    expect(movedNode?.invariants).toContain('custom-invariant-1')
  })

  it('renders views with detail levels, ER diagrams, depth limit and violations', async () => {
    root = makeTempProject()
    const store = new JsonlStore(root)

    // Setup nodes
    store.upsertNode({
      id: 'datastore:User',
      kind: 'datastore',
      name: 'User',
      datastoreKind: 'table',
      schemaReference: 'prisma/schema.prisma',
      source: 'parsed',
    })

    store.upsertNode({
      id: 'file:src/ui/dashboard.tsx',
      kind: 'file',
      path: 'src/ui/dashboard.tsx',
      language: 'typescript',
      hash: 'h1',
      size: 100,
      purpose: { text: 'Dashboard UI', source: 'parsed' },
      exports: [],
      imports: ['src/db/users.ts'],
      importedBy: [],
      reads: [],
      writes: [],
      usecases: [],
      invariants: [],
      changeRisk: 'LOW',
      lastAnalyzed: new Date().toISOString(),
      source: 'parsed',
    })

    store.upsertNode({
      id: 'file:src/db/users.ts',
      kind: 'file',
      path: 'src/db/users.ts',
      language: 'typescript',
      hash: 'h2',
      size: 100,
      purpose: { text: 'Database queries', source: 'parsed' },
      exports: [],
      imports: [],
      importedBy: ['src/ui/dashboard.tsx'],
      reads: [],
      writes: [],
      usecases: [],
      invariants: [],
      changeRisk: 'LOW',
      lastAnalyzed: new Date().toISOString(),
      source: 'parsed',
    })

    // UI importing DB is an architectural violation!
    store.upsertEdge({
      from: 'file:src/ui/dashboard.tsx',
      to: 'file:src/db/users.ts',
      kind: 'imports',
      source: 'parsed',
      resolved: true,
    })

    // Flow with 6 steps (exceeds max depth 3)
    store.upsertNode({
      id: 'flow:complex-flow',
      kind: 'flow',
      name: 'ComplexWorkflow',
      trigger: 'User action',
      steps: ['Step 1', 'Step 2', 'Step 3', 'Step 4', 'Step 5', 'Step 6'],
      description: 'Long workflow',
      source: 'parsed',
    })

    const renderer = new ViewRenderer(store)

    // 1. Test data ER diagram
    const erView = renderer.render({
      store,
      viewKind: 'data',
      detailLevel: 2,
      outputFormat: 'mermaid',
    })
    expect(erView.mermaid).toContain('erDiagram')
    expect(erView.mermaid).toContain('User')

    // 2. Test layers violation detection
    const layersView = renderer.render({
      store,
      viewKind: 'layers',
      detailLevel: 1,
      outputFormat: 'mermaid',
    })
    expect(layersView.edges.some((e) => e.violation)).toBe(true)
    expect(layersView.mermaid).toContain('VIOLATION')

    // 3. Test flow depth collapse at detailLevel 1
    const flowViewL1 = renderer.render({
      store,
      viewKind: 'flow',
      detailLevel: 1,
      outputFormat: 'json',
      target: 'ComplexWorkflow',
    })
    const summaryStep = flowViewL1.elements.find((e) => e.kind === 'step_summary')
    expect(summaryStep).toBeDefined()
    expect(summaryStep?.label).toContain('more steps')

    // 4. Test flow full steps at detailLevel 2
    const flowViewL2 = renderer.render({
      store,
      viewKind: 'flow',
      detailLevel: 2,
      outputFormat: 'json',
      target: 'ComplexWorkflow',
    })
    const step6 = flowViewL2.elements.find((e) => e.label.includes('Step 6'))
    expect(step6).toBeDefined()
  })
})
