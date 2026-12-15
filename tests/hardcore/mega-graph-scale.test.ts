import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import * as path from 'path'
import { performance } from 'perf_hooks'
import { DB } from '../../packages/dictionary/src/store/db'
import { computeBlastRadius } from '../../packages/cli/src/commands/blast'
import { cleanup, makeTempProject } from '../helpers'

describe('Hardcore Suite 1: Mega-Graph Scale, Density & 100-Level Recursion', () => {
  let root: string

  beforeEach(() => {
    root = makeTempProject()
  })

  afterEach(() => {
    try {
      cleanup(root)
    } catch {}
  })

  it('traverses 10,000 nodes and 30,000 edges without stack overflow or heap exhaustion', () => {
    const dbPath = path.join(root, '.esc', 'mega.sqlite')
    const db = new DB(dbPath)

    const NODE_COUNT = 10000
    const rawDb = db.db

    try {
      // Batch insert 10,000 nodes and 30,000 edges in a single transaction
      rawDb.exec('BEGIN TRANSACTION;')

      const insertNodeStmt = rawDb.prepare(
        'INSERT INTO graph_nodes_3d (id, layer, type, label, x, y, z, file, line, metadata) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      )
      const insertEdgeStmt = rawDb.prepare(
        'INSERT INTO graph_edges_3d (id, from_id, to_id, kind, label, metadata) VALUES (?, ?, ?, ?, ?, ?)'
      )

      for (let i = 0; i < NODE_COUNT; i++) {
        const layer = i % 3 === 0 ? 'frontend' : i % 3 === 1 ? 'api' : 'backend'
        const z = i % 3
        insertNodeStmt.run(
          `node_${i}`,
          layer,
          'component',
          `Label_${i}`,
          0,
          0,
          z,
          `src/file_${i % 100}.ts`,
          10,
          '{}'
        )

        // Connect node to 3 forward neighbors
        if (i + 1 < NODE_COUNT) {
          insertEdgeStmt.run(`e_${i}_1`, `node_${i}`, `node_${i + 1}`, 'calls', 'calls', '{}')
        }
        if (i + 2 < NODE_COUNT) {
          insertEdgeStmt.run(`e_${i}_2`, `node_${i}`, `node_${i + 2}`, 'reads', 'reads', '{}')
        }
        if (i + 3 < NODE_COUNT) {
          insertEdgeStmt.run(`e_${i}_3`, `node_${i}`, `node_${i + 3}`, 'references', 'references', '{}')
        }
      }

      rawDb.exec('COMMIT;')

      // Verify node and edge counts
      expect(db.getNodes3D().length).toBe(NODE_COUNT)
      expect(db.getEdges3D().length).toBeGreaterThanOrEqual(29990)

      // Traverse from node_0 across the mega graph
      const tStart = performance.now()
      const blast = computeBlastRadius('node_0', db, root)
      const tEnd = performance.now()
      const traversalMs = tEnd - tStart

      expect(blast).toBeDefined()
      expect(blast?.rootNode.id).toBe('node_0')
      expect(blast?.totalImpactCount).toBeGreaterThan(100)
      expect(traversalMs).toBeLessThanOrEqual(500.0) // Sub-second traversal on 10,000 nodes
    } finally {
      db.close()
    }
  })

  it('traverses a 100-level deep linear recursive chain without Maximum call stack size exceeded', () => {
    const dbPath = path.join(root, '.esc', 'deep-chain.sqlite')
    const db = new DB(dbPath)

    const DEPTH = 100
    const rawDb = db.db

    try {
      rawDb.exec('BEGIN TRANSACTION;')
      for (let i = 0; i <= DEPTH; i++) {
        db.insertNode3D(`chain_${i}`, 'api', 'service', `ChainNode_${i}`, 0, 0, 1, `src/chain.ts`, i)
        if (i > 0) {
          db.insertEdge3D(`chain_${i - 1}`, `chain_${i}`, 'calls', 'delegates')
        }
      }
      rawDb.exec('COMMIT;')

      // Compute blast radius from head of the 100-deep chain
      const blast = computeBlastRadius('chain_0', db, root)

      expect(blast).toBeDefined()
      expect(blast?.rootNode.id).toBe('chain_0')
      // All 100 downstream nodes must be found in the blast radius
      expect(blast?.totalImpactCount).toBe(DEPTH)
    } finally {
      db.close()
    }
  })

  it('terminates without infinite loops on dense cyclic graph K_50 with 2,450 edges', () => {
    const dbPath = path.join(root, '.esc', 'cyclic.sqlite')
    const db = new DB(dbPath)

    const K = 50
    const rawDb = db.db

    try {
      rawDb.exec('BEGIN TRANSACTION;')
      for (let i = 0; i < K; i++) {
        db.insertNode3D(`k_node_${i}`, 'backend', 'model', `CyclicModel_${i}`, 0, 0, 2, 'models.ts', i)
      }

      // Connect every node to every other node (K * (K - 1) = 2,450 cyclic edges)
      for (let i = 0; i < K; i++) {
        for (let j = 0; j < K; j++) {
          if (i !== j) {
            db.insertEdge3D(`k_node_${i}`, `k_node_${j}`, 'relates', 'bidirectional')
          }
        }
      }
      rawDb.exec('COMMIT;')

      // Traverse from k_node_0
      const tStart = performance.now()
      const blast = computeBlastRadius('k_node_0', db, root)
      const tEnd = performance.now()

      expect(blast).toBeDefined()
      // All 49 other nodes in the complete cycle are impacted
      expect(blast?.totalImpactCount).toBe(K - 1)
      expect(tEnd - tStart).toBeLessThanOrEqual(50.0)
    } finally {
      db.close()
    }
  })
})
