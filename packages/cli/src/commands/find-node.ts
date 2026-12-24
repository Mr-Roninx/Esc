import type { JsonlStore } from '@esc/dictionary'

type MapNode = ReturnType<JsonlStore['getNodes']>[number]

const PREFIXES = ['file:', 'symbol:', 'component:', 'page:', 'route:', 'datastore:', 'table:', 'endpoint:']

const textOf = (node: MapNode, key: 'name' | 'path') => {
  const value = (node as unknown as Record<string, unknown>)[key]
  return typeof value === 'string' ? value : ''
}

/**
 * What someone means by a name on the command line: a full id, a path, `file#name`, or only the
 * name of a function, file, route or table. Several results mean the name alone does not say which.
 */
export function findNodes(store: JsonlStore, target: string): MapNode[] {
  const query = target.trim().replace(/\\/g, '/')
  if (!query) return []
  const exact = ['', ...PREFIXES].map((prefix) => store.getNode(prefix + query)).find(Boolean)
  if (exact) return [exact]

  const named = store.getNodes().filter((node) => textOf(node, 'name') === query)
  const ends = (value: string) => value.endsWith(`/${query}`)
  const found = named.length > 0 ? named : store.getNodes().filter((node) => ends(textOf(node, 'path')) || ends(node.id))
  // A component is on the map as the function that makes it too. The function has all the links
  const isTwin = (node: MapNode) =>
    ['component', 'page', 'flow'].includes(node.kind) && found.some((other) => other.kind === 'symbol')
  return found.filter((node) => !isTwin(node))
}

/** The one thing a name stands for. Stops with a clear message when there is none, or more than one. */
export function findNode(store: JsonlStore, target: string): MapNode {
  const found = findNodes(store, target)
  if (found.length === 1) return found[0]
  if (found.length === 0) throw new Error(`Nothing on the map is called "${target}".`)
  const names = found.slice(0, 10).map((node) => `  ${node.id.replace(/^(?:symbol|file):/, '')}`)
  const more = found.length > 10 ? [`  and ${found.length - 10} more`] : []
  throw new Error([`"${target}" can mean several things. Use one of these:`, ...names, ...more].join('\n'))
}

/** The shortest way from one thing to another by following what uses what. Null when there is none. */
export function findRoute(store: JsonlStore, from: string, to: string): string[] | null {
  const withContents = (id: string) => {
    const inside = id.startsWith('file:') ? `:${id.slice('file:'.length)}#` : null
    return [id, ...(inside ? store.getNodes().filter((node) => node.id.includes(inside)).map((node) => node.id) : [])]
  }
  const start = withContents(from)
  const goal = new Set(withContents(to))
  const next = new Map<string, string[]>()
  for (const edge of store.getEdges()) {
    if (!edge.resolved) continue
    const targets = next.get(edge.from)
    if (targets) targets.push(edge.to)
    else next.set(edge.from, [edge.to])
  }
  const cameFrom = new Map<string, string | null>(start.map((id) => [id, null]))
  for (const id of cameFrom.keys()) {
    if (goal.has(id)) {
      const route = [id]
      for (let step = cameFrom.get(id); step; step = cameFrom.get(step)) route.unshift(step)
      return route
    }
    for (const target of next.get(id) ?? []) if (!cameFrom.has(target)) cameFrom.set(target, id)
  }
  return null
}
