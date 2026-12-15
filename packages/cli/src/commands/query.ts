import * as fs from 'fs'
import * as path from 'path'
import { JsonlStore } from '@esc/dictionary'

interface QueryOptions {
  budget?: number
  depth?: number
}

export function cmdQuery(text: string, options: QueryOptions): void {
  const projectRoot = process.cwd()

  if (!fs.existsSync(path.join(projectRoot, '.esc', 'config.json'))) {
    console.error('Esc is not initialized in this project. Run `esc init` first.')
    process.exit(1)
  }

  const store = new JsonlStore(projectRoot)
  const budget = options.budget ?? 2000
  const depth = options.depth ?? 1

  const queryTerms = text
    .toLowerCase()
    .split(/[^a-zA-Z0-9_-]+/)
    .filter((t) => t.length > 1)

  const nodes: any[] = [
    ...store.getNodes(),
    ...store.getClaims().map((c) => ({
      ...c,
      kind: 'claim',
      text: `${c.predicate}: ${typeof c.value === 'string' ? c.value : JSON.stringify(c.value ?? '')}`,
    })),
  ]
  const N = nodes.length

  if (N === 0) {
    console.log('Knowledge graph is empty. Run `esc sync` first.')
    return
  }

  // Tokenize each document
  interface DocProfile {
    node: any
    tokens: string[]
    termFreq: Map<string, number>
    length: number
  }

  const docProfiles: DocProfile[] = []
  let totalLength = 0

  for (const node of nodes) {
    const rawText = [
      node.id,
      node.kind,
      (node as any).name || '',
      (node as any).path || '',
      (node as any).purpose?.text || '',
      (node as any).actor || '',
      (node as any).text || '',
      (node as any).rationale || '',
      (node as any).description || '',
      (node as any).trigger || '',
      Array.isArray((node as any).linkedNodes) ? (node as any).linkedNodes.join(' ') : '',
      Array.isArray((node as any).invariants) ? (node as any).invariants.join(' ') : '',
      Array.isArray((node as any).exports) ? (node as any).exports.map((e: any) => e.name).join(' ') : '',
    ].join(' ')

    const tokens = rawText
      .toLowerCase()
      .split(/[^a-zA-Z0-9_-]+/)
      .filter((t) => t.length > 1)

    const termFreq = new Map<string, number>()
    for (const token of tokens) {
      termFreq.set(token, (termFreq.get(token) ?? 0) + 1)
    }

    docProfiles.push({
      node,
      tokens,
      termFreq,
      length: tokens.length,
    })
    totalLength += tokens.length
  }

  const avgdl = totalLength / N || 1
  const k1 = 1.2
  const b = 0.75

  // Compute document frequencies n(q)
  const docFreq = new Map<string, number>()
  for (const term of queryTerms) {
    let count = 0
    for (const doc of docProfiles) {
      if (doc.termFreq.has(term)) count++
    }
    docFreq.set(term, count)
  }

  // Compute BM25 score for each document
  const scored = docProfiles.map((doc) => {
    let score = 0
    for (const term of queryTerms) {
      const freq = doc.termFreq.get(term) ?? 0
      if (freq === 0) continue

      const nq = docFreq.get(term) ?? 0
      const idf = Math.log((N - nq + 0.5) / (nq + 0.5) + 1)
      const tfNumerator = freq * (k1 + 1)
      const tfDenominator = freq + k1 * (1 - b + b * (doc.length / avgdl))

      score += idf * (tfNumerator / tfDenominator)
    }
    return { node: doc.node, score }
  })

  scored.sort((a, b) => b.score - a.score)

  const topNodes = scored.filter((s) => s.score > 0).slice(0, Math.max(1, Math.floor(budget / 50)))

  // Expand along edges to requested depth
  const edgeMap = new Map<string, { from: string; to: string; kind: string }[]>()
  const edges = store.getEdges()
  for (const edge of edges) {
    const list = edgeMap.get(edge.from) ?? []
    list.push(edge)
    edgeMap.set(edge.from, list)
  }

  const collected = new Set<string>()
  let frontier: string[] = topNodes.map((s) => s.node.id)
  for (const id of frontier) {
    collected.add(id)
  }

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

  const nodeById = new Map(nodes.map((n) => [n.id, n]))
  const resultNodes = [...collected].map((id) => nodeById.get(id)).filter(Boolean)

  let tokenCount = 0
  const lines: string[] = []
  lines.push(`# Query: "${text}" (BM25 Ranked)`)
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
