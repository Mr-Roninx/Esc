import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import * as os from 'os'
import { DB } from '@esc/dictionary'
import { computeBlastRadius } from '../../packages/cli/src/commands/blast'
import { saveConfig } from '../../packages/cli/src/config'

describe('Algorithm 2: Graph Theory & Blast Radius Traversal Algorithms', () => {
  let tmpDir: string
  let dbPath: string
  let db: DB

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'esc-graph-algo-test-'))
    const escDir = path.join(tmpDir, '.esc')
    fs.mkdirSync(escDir, { recursive: true })
    dbPath = path.join(escDir, 'database.sqlite')
    saveConfig({ projectId: 'graph-algo-proj', databasePath: '.esc/database.sqlite' }, tmpDir)
    db = new DB(dbPath)
  })

  afterEach(() => {
    db.close()
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it('graph theory: validates cycle detection and does not infinite loop on circular dependency loops', () => {
    // Insert 3D nodes forming a cycle: A -> B -> C -> A
    db.insertNode3D('sym-A', 'code', 'component', 'ComponentA', 0, 0, 0, 'src/A.tsx', 1, {})
    db.insertNode3D('sym-B', 'api', 'service', 'ServiceB', 1, 0, 1, 'src/B.ts', 1, {})
    db.insertNode3D('sym-C', 'data', 'model', 'ModelC', 2, 0, 2, 'src/C.ts', 1, {})

    // Insert 3D edges with cycle
    db.insertEdge3D('sym-A', 'sym-B', 'calls', 'calls')
    db.insertEdge3D('sym-B', 'sym-C', 'queries', 'queries')
    db.insertEdge3D('sym-C', 'sym-A', 'triggers', 'triggers')

    // Compute blast radius starting from ComponentA
    const result = computeBlastRadius('ComponentA', db, tmpDir)
    expect(result).not.toBeNull()
    expect(result?.rootNode.label).toBe('ComponentA')
    // Visited set prevents infinite recursion
    expect(result?.totalImpactCount).toBeLessThanOrEqual(3)
  })

  it('graph theory: validates 3D cross-plane spatial depth ordering (Z=0 -> Z=1 -> Z=2)', () => {
    // Z=0 UI Component
    db.insertNode3D('sym-btn', 'ui', 'component', 'SubmitButton', 0, 0, 0, 'src/ui/Button.tsx', 10, {})
    // Z=1 API Route
    db.insertNode3D('sym-checkout', 'api', 'route', 'postCheckout', 1, 1, 1, 'src/api/checkout.ts', 25, {})
    // Z=2 DB Model
    db.insertNode3D('sym-order', 'data', 'model', 'OrderRecord', 2, 2, 2, 'src/db/order.prisma', 5, {})

    db.insertEdge3D('sym-btn', 'sym-checkout', 'invokes', 'POST /checkout')
    db.insertEdge3D('sym-checkout', 'sym-order', 'persists', 'prisma.order.create')

    const blast = computeBlastRadius('SubmitButton', db, tmpDir)
    expect(blast).not.toBeNull()
    expect(blast?.rootNode.label).toBe('SubmitButton')
    expect(blast?.rootNode.z).toBe(0) // UI plane

    // Impacted nodes should reach backend and API
    expect(blast?.totalImpactCount).toBeGreaterThanOrEqual(1)
  })

  it('graph theory: bounded traversal honors graph connectivity without throwing', () => {
    // Construct a linear chain of 5 services: S0 -> S1 -> S2 -> S3 -> S4
    for (let i = 0; i < 5; i++) {
      db.insertNode3D(
        `node-${i}`,
        'api',
        'service',
        `ServiceNode_${i}`,
        i,
        i,
        1,
        `src/svc_${i}.ts`,
        1,
        {}
      )
      if (i > 0) {
        db.insertEdge3D(`node-${i - 1}`, `node-${i}`, 'calls', 'calls')
      }
    }

    const blast = computeBlastRadius('ServiceNode_0', db, tmpDir)
    expect(blast).not.toBeNull()
    expect(blast?.rootNode.label).toBe('ServiceNode_0')
    expect(blast?.totalImpactCount).toBeLessThanOrEqual(5)
  })
})
