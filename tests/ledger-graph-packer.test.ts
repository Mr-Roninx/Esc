import * as path from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  Confidence,
  DB,
  Graph,
  Ledger,
  Packer,
  Source,
} from '@esc/dictionary'
import { cleanup, dbPath, makeTempProject, seedProject } from './helpers'

describe('ledger, graph, and packer', () => {
  let root: string | undefined
  let db: DB | undefined

  afterEach(() => {
    db?.close()
    if (root) cleanup(root)
    db = undefined
    root = undefined
  })

  it('appends and idempotently merges ledger events', () => {
    root = makeTempProject()
    const ledgerA = new Ledger(path.join(root, '.esc', 'ledger-a'))
    const ledgerB = new Ledger(path.join(root, '.esc', 'ledger-b'))

    ledgerB.append({
      branch: 'main',
      commit: 'abc123',
      source: Source.Agent,
      confidence: Confidence.High,
      evidence: 'Added tenant check to users route',
    })

    ledgerA.merge(ledgerB)
    ledgerA.merge(ledgerB)

    const events = ledgerA.replay()
    expect(events).toHaveLength(1)
    expect(events[0].evidence).toContain('tenant check')
    expect(events[0].source).toBe(Source.Agent)
  })

  it('traces the 3D graph end to end and finds paths', () => {
    const graph = new Graph()
    graph.addNode3D({
      id: 'ui',
      layer: 'frontend',
      type: 'component',
      label: 'DashboardPage',
      coordinates: { x: 0, y: 0, z: 0 },
      filePath: 'src/app/dashboard/page.tsx',
      line: 1,
      metadata: {},
    })
    graph.addNode3D({
      id: 'api',
      layer: 'api',
      type: 'route',
      label: 'GET /api/users',
      coordinates: { x: 0, y: 0, z: 1 },
      filePath: 'src/app/api/users/route.ts',
      line: 1,
      metadata: {},
    })
    graph.addNode3D({
      id: 'db',
      layer: 'backend',
      type: 'model',
      label: 'User',
      coordinates: { x: 0, y: 0, z: 2 },
      filePath: 'prisma/schema.prisma',
      line: 1,
      metadata: {},
    })
    graph.addEdge3D({ from: 'ui', to: 'api', kind: 'calls' })
    graph.addEdge3D({ from: 'api', to: 'db', kind: 'reads' })

    const chain = graph.traceEndToEnd('ui')
    expect(chain.map((item) => item.label)).toEqual(
      expect.arrayContaining(['DashboardPage', 'calls -> GET /api/users', 'reads -> User'])
    )
    expect(graph.findPath('ui', 'db')).toEqual(['ui', 'api', 'db'])
    expect(graph.generateFlowchartForTrace('ui')).toContain('flowchart')
    expect(graph.getNodesByLayer('api')).toHaveLength(1)
  })

  it('packs task context, file cards, and digests from the database', () => {
    root = makeTempProject()
    seedProject(root)
    db = new DB(dbPath(root))

    const graph = new Graph()
    for (const node of db.getNodes3D()) {
      graph.addNode3D({
        id: node.id,
        layer: node.layer,
        type: node.type,
        label: node.label,
        coordinates: { x: node.x, y: node.y, z: node.z },
        filePath: node.file,
        line: node.line,
        metadata: JSON.parse(node.metadata || '{}'),
      })
    }
    for (const edge of db.getEdges3D()) {
      graph.addEdge3D({
        from: edge.from_id,
        to: edge.to_id,
        kind: edge.kind,
        label: edge.label,
      })
    }

    const packer = new Packer(graph, db)
    const taskCard = packer.packTaskContext('Add tenant-scoped users', 500)
    expect(taskCard.content).toContain('Add tenant-scoped users')
    expect(taskCard.content.length).toBeGreaterThan(0)

    const fileCard = packer.packFileCard('src/app/dashboard/page.tsx')
    expect(fileCard.content).toContain('src/app/dashboard/page.tsx')

    const digest = packer.packDigest()
    expect(digest).toContain('ESC PROJECT DIGEST')
    expect(digest).toContain('Data Models: 1')
  })
})
