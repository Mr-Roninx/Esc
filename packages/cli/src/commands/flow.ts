import { loadConfig, requireProject } from '../config'
import { DB, Graph, JsonlStore } from '@esc/dictionary'
import { findNode, findRoute } from './find-node'

export async function cmdFlow(target?: string): Promise<void> {
  const config = loadConfig()
  const db = new DB(config.databasePath)

  try {
    if (!target) {
      const flows = db.getFlows()
      console.log('=== Esc Extracted Logic Flowcharts ===')
      if (flows.length === 0) {
        console.log('No logic flows extracted. Run `esc sync` to analyze code.')
      } else {
        for (const f of flows) {
          const steps = JSON.parse(f.steps_json || '[]')
          console.log(`- ${f.name}() (${f.file}:${f.line}) [${steps.length} steps]`)
        }
        console.log('\nRun `esc flow <name>` to view a specific flowchart.')
      }
      console.log('======================================')
      return
    }

    const flow = db.getFlow(target)
    if (!flow) {
      throw new Error(`No flow is called "${target}". Run \`esc flow\` to list them.`)
    }

    console.log(`=== Logic Flowchart: ${flow.name}() ===`)
    console.log(`File: ${flow.file}:${flow.line}`)
    console.log(`Trigger: ${flow.trigger}`)
    console.log('\n--- Step-by-Step Execution Sequence ---')
    const steps = JSON.parse(flow.steps_json || '[]')
    for (let i = 0; i < steps.length; i++) {
      const s = steps[i]
      const prefix = s.type === 'decision' || s.type === 'guard' ? '◈' : s.type === 'mutation' ? '⛁' : '▶'
      console.log(`  ${prefix} Step ${i + 1} [${s.type.toUpperCase()}]: ${s.label}`)
      if (s.trueBranchId) console.log(`      ↳ True: ${s.trueBranchId}`)
      if (s.falseBranchId) console.log(`      ↳ False: ${s.falseBranchId}`)
    }

    console.log('\n--- Mermaid Diagram ---')
    console.log(flow.mermaid_chart)
    console.log('======================================')
  } finally {
    db.close()
  }
}

export async function cmdTrace(target: string): Promise<void> {
  if (!target) {
    throw new Error('Usage: esc trace "<element or symbol>" or esc trace "<from> -> <to>"')
  }

  const [from, to] = target.split('->').map((part) => part.trim())
  if (to) {
    requireProject(process.cwd())
    const store = new JsonlStore(process.cwd())
    const start = findNode(store, from).id
    const end = findNode(store, to).id
    const route = findRoute(store, start, end)
    if (!route) throw new Error(`${start} does not lead to ${end}.`)
    console.log(`=== Path: ${start} -> ${end} ===`)
    console.log(route.map((id) => `  ${id}`).join('\n          ↓\n'))
    return
  }

  const config = loadConfig()
  const db = new DB(config.databasePath)
  const graph = new Graph()

  try {
    // Populate graph from 3D nodes and edges
    const nodes = db.getNodes3D()
    const edges = db.getEdges3D()

    for (const n of nodes) {
      graph.addNode3D({
        id: n.id,
        layer: n.layer,
        type: n.type,
        label: n.label,
        coordinates: { x: n.x, y: n.y, z: n.z },
        filePath: n.file,
        line: n.line,
        metadata: JSON.parse(n.metadata || '{}'),
      })
    }

    for (const e of edges) {
      graph.addEdge3D({
        from: e.from_id,
        to: e.to_id,
        kind: e.kind,
        label: e.label,
      })
    }

    console.log(`=== 3D Cross-Layer Trace: "${target}" ===`)
    const chain = graph.traceEndToEnd(target)

    if (chain.length === 0) {
      throw new Error(`Nothing on the map is called "${target}".`)
    } else {
      for (let i = 0; i < chain.length; i++) {
        const item = chain[i]
        const z = item.layer === 'frontend' ? 'Z=0' : item.layer === 'api' ? 'Z=1' : 'Z=2'
        console.log(`  [${z} ${item.layer.toUpperCase()}] ${item.label} (${item.detail})`)
        if (i < chain.length - 1) {
          console.log(`          ↓`)
        }
      }

      console.log('\n--- Cross-Layer Flowchart ---')
      console.log(graph.generateFlowchartForTrace(target))
    }

    console.log('==========================================')
  } finally {
    db.close()
  }
}
