import { GraphSearch, JsonlStore } from '@esc/dictionary'
import { requireProject } from '../config'

interface QueryOptions {
  budget?: number
  depth?: number
  related?: string[]
}

/** The words given with --related: `--related "lock, mutex"`. */
export function relatedWordsFrom(value: unknown): string[] {
  if (typeof value !== 'string') return []
  return value.split(',').map((word) => word.trim().slice(0, 60)).filter(Boolean).slice(0, 20)
}

export function cmdQuery(text: string, options: QueryOptions): void {
  const projectRoot = process.cwd()

  requireProject(projectRoot)

  const store = new JsonlStore(projectRoot)
  const budget = options.budget ?? 2000
  const depth = options.depth ?? 1

  const nodes = [...store.getNodes(), ...store.getClaims()]
  if (nodes.length === 0) {
    console.log('Knowledge graph is empty. Run `esc sync` first.')
    return
  }

  const hits = new GraphSearch(projectRoot, store).search(text, Math.max(1, Math.floor(budget / 50)), options.related)

  // Expand along edges to requested depth
  const edgeMap = new Map<string, { from: string; to: string; kind: string }[]>()
  const edges = store.getEdges()
  for (const edge of edges) {
    const list = edgeMap.get(edge.from) ?? []
    list.push(edge)
    edgeMap.set(edge.from, list)
  }

  const collected = new Set<string>()
  let frontier: string[] = hits.map((hit) => hit.item.id)
  for (const id of frontier) {
    collected.add(id)
  }
  frontier = frontier.slice(0, 5) // What surrounds a weak match is noise

  let currentDepth = 0
  while (currentDepth < depth && frontier.length > 0) {
    const nextFrontier: string[] = []
    for (const id of frontier) {
      const outgoing = edgeMap.get(id) ?? []
      for (const edge of outgoing) {
        if (!collected.has(edge.to)) {
          collected.add(edge.to)
          nextFrontier.push(edge.to)
        }
      }
    }
    frontier = nextFrontier
    currentDepth++
  }

  const nodeById = new Map<string, any>(nodes.map((n) => [n.id, n]))
  for (const { item } of hits) nodeById.set(item.id, item)
  const resultNodes = [...collected].map((id) => nodeById.get(id)).filter(Boolean)

  let tokenCount = 0
  const lines: string[] = []
  lines.push(`# Query: "${text}"`)
  lines.push(`Budget: ${budget} tokens, Depth: ${depth}`)
  lines.push(`Results: ${resultNodes.length} nodes`)
  lines.push('')

  for (const node of resultNodes) {
    if (!node) continue
    const label = getNodeLabel(node)
    const entry = `- ${node.id} (${node.kind}): ${label}`
    const entryTokens = Math.ceil(entry.length / 4)
    if (tokenCount + entryTokens > budget) break
    tokenCount += entryTokens
    lines.push(entry)
  }

  lines.push('')
  lines.push(`Estimated tokens: ${tokenCount}/${budget}`)
  if (!options.related?.length) lines.push('Not what you need? Add words the code may use: --related "word, word"')

  console.log(lines.join('\n'))
}

function getNodeLabel(node: any): string {
  if (node.kind === 'file') return `${node.path} (${node.purpose?.text || node.language})`
  if (node.kind === 'symbol') return `${node.name}: ${node.signature || node.symbolKind}`
  if (node.kind === 'route') return `${node.method} ${node.path}`
  if (node.kind === 'flow') return `Flow: ${node.name}`
  if (node.kind === 'usecase') return `Usecase: ${node.actor}`
  if (node.kind === 'decision') return `Decision: ${node.text}`
  if (node.kind === 'claim') return `[${node.predicate}] ${typeof node.value === 'string' ? node.value : JSON.stringify(node.value ?? '')}`
  return node.name || node.id
}
