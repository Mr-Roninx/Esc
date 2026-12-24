import * as path from 'path'
import { FileCache } from '../core/file-cache'
import type { Edge } from '../model/edge-types'
import type { FileNode, SymbolNode } from '../model/node-types'
import type { JsonlStore } from '../store/jsonl'
import { CODE_FILE } from './code'
import { codeCache, findCodeLinks } from './code/code-linker'
import { hasMembers, readMembers, settledKey } from './members'
import { readUsages, USAGE_FILE, type FileUsages, type ReExport } from './usages'

const usageCache = (root: string) => new FileCache(root, 'usages', 5, readUsages)

type ResolveImport = (source: string, fromFile: string) => string | null

/** What a file saved under a name. Code can use names every object has too, such as `toString`. */
const own = <T>(saved: Record<string, T> | undefined, name: string): T | undefined =>
  saved && Object.hasOwn(saved, name) ? saved[name] : undefined

const edgeKey = (edge: Pick<Edge, 'from' | 'to' | 'kind'>) => `${edge.from}->${edge.to}->${edge.kind}`

/** False for a project mapped before these links existed, or by a version that read them differently. */
export function hasCurrentUsageLinks(root: string): boolean {
  return usageCache(root).load() !== null && hasMembers(root) && codeCache(root).load() !== null
}

export function isUsageEdge(edge: Edge): boolean {
  return edge.source === 'derived' && (edge.kind === 'calls' || edge.kind === 'depends_on')
}

/**
 * Links each function to the ones it uses, across files. All links are worked out again on every
 * run, so a function that was renamed or moved never keeps links to its old place. Only files
 * that changed are read; the rest comes from a cache that can be deleted at any time.
 */
export class UsageLinker {
  constructor(
    private readonly root: string,
    private readonly store: JsonlStore,
    private readonly resolveImport: ResolveImport,
    private readonly resolveImportTargets: (source: string, fromFile: string) => string[]
  ) {}

  /** Updates the stored links and returns what changed. */
  link(): { added: Edge[]; removed: Edge[] } {
    const nodes = this.store.getNodes<FileNode>('file')
    const symbols = new Set(this.store.getNodes<SymbolNode>('symbol').map((symbol) => symbol.id))
    const files = usageCache(this.root).refresh(nodes.filter((node) => USAGE_FILE.test(node.path)))
    const code = codeCache(this.root).refresh(nodes.filter((node) => CODE_FILE.test(node.path)))
    const hashes = new Map(nodes.map((node) => [node.path, node.hash]))
    const links = [...this.findLinks(files, symbols, hashes), ...findCodeLinks(code, symbols, this.resolveImportTargets)]
    const wanted = new Map(links.map((edge) => [edgeKey(edge), edge]))
    const present = new Map(this.store.getEdges().filter(isUsageEdge).map((edge) => [edgeKey(edge), edge]))

    const removed = [...present.values()].filter((edge) => !wanted.has(edgeKey(edge)))
    const changed = [...wanted.values()].filter((edge) => {
      const old = present.get(edgeKey(edge))
      return !old || JSON.stringify(old.evidence) !== JSON.stringify(edge.evidence)
    })
    this.store.deleteEdges(removed)
    this.store.upsertEdges(changed)
    return { added: changed.filter((edge) => !present.has(edgeKey(edge))), removed }
  }

  private findLinks(files: Map<string, FileUsages>, symbols: Set<string>, hashes: Map<string, string>): Edge[] {
    const symbolId = (file: string, name: string) => `symbol:${file}#${name}`

    const resolved = new Map<string, string | null>()
    const moduleFile = (source: string, fromFile: string): string | null => {
      const key = `${path.posix.dirname(fromFile)}\0${source}`
      let file = resolved.get(key)
      if (file === undefined) {
        // `./thing.js` in TypeScript means thing.ts
        file = this.resolveImport(source, fromFile) ?? this.resolveImport(source.replace(/\.[cm]?js$/, ''), fromFile)
        resolved.set(key, file)
      }
      return file
    }

    type Place = { file: string; name: string }

    /**
     * Follows re-exports to the file and name where something is really declared.
     * The name is '*' when it stands for a whole module, as in `export * as util from './util'`.
     */
    const declaredAt = (file: string, name: string, seen = new Set<string>()): Place | null => {
      const key = `${file}#${name}`
      if (seen.has(key)) return null
      seen.add(key)
      const exported = files.get(file)?.reExports ?? []
      const passedOn = findIn(exported, file, name, seen)
      if (passedOn !== undefined) return passedOn
      const declared = files.get(file)?.declared
      if (declared ? declared.includes(name) : symbols.has(symbolId(file, name))) return { file, name }
      return findInAll(exported, file, name, seen)
    }

    /** Undefined when the name is not in the list, null when it leads out of the project. */
    const findIn = (list: ReExport[], file: string, name: string, seen: Set<string>): Place | null | undefined => {
      const named = list.find((item) => item.name === name && item.name !== '*')
      if (!named) return undefined
      const target = named.from === null ? file : moduleFile(named.from, file)
      if (!target) return null
      return named.imported === '*' ? { file: target, name: '*' } : declaredAt(target, named.imported, seen)
    }

    const findInAll = (list: ReExport[], file: string, name: string, seen: Set<string>): Place | null => {
      for (const item of list) {
        const target = item.name === '*' && item.from !== null ? moduleFile(item.from, file) : null
        const found = target && declaredAt(target, name, seen)
        if (found) return found
      }
      return null
    }

    /** Where `z.iso.date` leads, and how many of the names after `z` it took to get there. */
    const follow = (start: Place | null, path: string[]): { place: Place; steps: number } | null => {
      let place = start
      let steps = 0
      while (place && steps < path.length) {
        const group: ReExport[] | undefined = own(files.get(place.file)?.groups, place.name)
        if (place.name !== '*' && !group) break
        const seen = new Set<string>()
        place = group
          ? (findIn(group, place.file, path[steps], seen) ?? findInAll(group, place.file, path[steps], seen))
          : declaredAt(place.file, path[steps], seen)
        steps++
      }
      return place && place.name !== '*' ? { place, steps } : null
    }

    /** The files whose classes a file can know about: its imports, and what those pass on. */
    const reachable = (file: string): Set<string> => {
      const found = new Set([file])
      const visit = (from: string, sources: Array<string | null>) => {
        for (const source of sources) {
          const target = source && moduleFile(source, from)
          if (!target || found.has(target)) continue
          found.add(target)
          visit(target, files.get(target)?.reExports.map((item) => item.from) ?? [])
        }
      }
      visit(file, files.get(file)?.modules ?? [])
      return found
    }

    const links = new Map<string, Edge>()
    const addLink = (file: string, by: string | null, target: Place, call: boolean, line: number) => {
      const caller = by && symbolId(file, by)
      const from = caller && symbols.has(caller) ? caller : `file:${file}`
      const to = symbolId(target.file, target.name)
      if (from === to || !symbols.has(to)) return
      const pair = `${from}\0${to}`
      const known = links.get(pair)
      if (known && (known.kind === 'calls' || !call)) return
      links.set(pair, {
        from,
        to,
        kind: call ? 'calls' : 'depends_on',
        source: 'derived',
        resolved: true,
        evidence: [{ kind: 'static', file, line_start: line, line_end: line, parser: 'typescript', provenance: 'parsed' }],
      })
    }

    const members = readMembers(this.root, files, hashes, moduleFile)
    for (const [file, { usages }] of files) {
      const { uses = [], settled = [] } = members.get(file) ?? {}
      for (const { by, call, line, ...target } of uses) addLink(file, by, target, call, line)
      const certain = new Set(settled)
      let nearby: Set<string> | undefined
      for (const usage of usages) {
        // The types know better than the name what a method belongs to
        if (usage.owner && certain.has(settledKey(usage.by, usage.name))) continue
        const { path = [] } = usage
        const start = usage.from === null ? file : moduleFile(usage.from, file)
        const targets: Array<Place & { call: boolean }> = []
        if (usage.owner === '?') {
          // `z.iso.date()` is a function in a module, not a method
          if (usage.from !== null && start && follow({ file: start, name: '*' }, path)?.steps === path.length) continue
          // Only certain when a single class this file can see has a method with that name
          nearby ??= reachable(file)
          const owners = [...nearby].filter((other) =>
            Object.values(files.get(other)?.methods ?? {}).some((names) => names.includes(usage.name))
          )
          if (owners.length === 1) targets.push({ file: owners[0], name: usage.name, call: usage.call })
        } else if (start && usage.owner) {
          const owner = declaredAt(start, usage.owner)
          if (owner && own(files.get(owner.file)?.methods, owner.name)?.includes(usage.name)) {
            targets.push({ file: owner.file, name: usage.name, call: usage.call })
          }
        } else if (start) {
          const first = declaredAt(start, usage.name)
          const last = follow(first, path)
          if (last) targets.push({ ...last.place, call: usage.call && last.steps === path.length })
          // A group is used too, not only what was read from it
          if (first && first.name !== '*' && last && last.steps > 0) targets.push({ ...first, call: false })
        }

        for (const { call, ...target } of targets) addLink(file, usage.by, target, call, usage.line)
      }
    }
    return [...links.values()]
  }
}
