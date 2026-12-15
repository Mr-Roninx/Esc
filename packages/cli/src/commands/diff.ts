import { GraphDiffEngine } from '@esc/dictionary'

export interface DiffOptions {
  from?: string
  to?: string
}

export async function cmdDiff(options: DiffOptions = {}): Promise<void> {
  const root = process.cwd()
  const engine = new GraphDiffEngine(root)
  const result = engine.diff(options.from, options.to)

  console.log(`=== Esc Temporal Graph Diff ===`)
  console.log(`Comparing: ${result.fromRevision} -> ${result.toRevision}`)
  console.log(`Summary:   ${result.summary}\n`)

  if (result.addedNodes.length > 0) {
    console.log(`Added Nodes (+${result.addedNodes.length}):`)
    for (const n of result.addedNodes) {
      console.log(`  + [${n.kind}] ${n.id}`)
    }
  }

  if (result.removedNodes.length > 0) {
    console.log(`Removed Nodes (-${result.removedNodes.length}):`)
    for (const n of result.removedNodes) {
      console.log(`  - [${n.kind}] ${n.id}`)
    }
  }

  if (result.modifiedNodes.length > 0) {
    console.log(`Modified Nodes (~${result.modifiedNodes.length}):`)
    for (const n of result.modifiedNodes) {
      console.log(`  ~ [${n.kind}] ${n.id}`)
    }
  }

  if (result.addedEdges.length > 0) {
    console.log(`Added Edges (+${result.addedEdges.length}):`)
    for (const e of result.addedEdges) {
      console.log(`  + ${e.from} -(${e.kind})-> ${e.to}`)
    }
  }

  if (result.removedEdges.length > 0) {
    console.log(`Removed Edges (-${result.removedEdges.length}):`)
    for (const e of result.removedEdges) {
      console.log(`  - ${e.from} -(${e.kind})-> ${e.to}`)
    }
  }

  if (result.totalChanges === 0) {
    console.log('No architectural node or edge differences detected between revisions.')
  }
}
