import * as path from 'path'
import { FileCache } from '../core/file-cache'
import type { Edge } from '../model/edge-types'
import type { FileNode, SymbolNode } from '../model/node-types'
import type { JsonlStore } from '../store/jsonl'
import { CODE_FILE } from './code'
import { codeCache, findCodeLinks } from './code/code-linker'
import { readUsages, USAGE_FILE, type FileUsages } from './usages'

const usageCache = (root: string) => new FileCache(root, 'usages', 2, readUsages)

type ResolveImport = (source: string, fromFile: string) => string | null

const edgeKey = (edge: Pick<Edge, 'from' | 'to' | 'kind'>) => `${edge.from}->${edge.to}->${edge.kind}`

/** False for a project mapped before these links existed, or by a version that read them differently. */
export function hasCurrentUsageLinks(root: string): boolean {
  return usageCache(root).load() !== null && codeCache(root).load() !== null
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
    const links = [...this.findLinks(files, symbols), ...findCodeLinks(code, symbols, this.resolveImportTargets)]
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

  private findLinks(files: Map<string, FileUsages>, symbols: Set<string>): Edge[] {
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

    /** Follows re-exports to the file and name where something is really declared. */
    const declaredAt = (file: string, name: string, seen = new Set<string>()): { file: string; name: string } | null => {
      const key = `${file}#${name}`
      if (seen.has(key)) return null
      seen.add(key)
      const exported = files.get(file)?.reExports ?? []
      const named = exported.find((item) => item.name === name)
      if (named) {
        const target = named.from === null ? file : moduleFile(named.from, file)
        return target ? declaredAt(target, named.imported, seen) : null
      }
      if (symbols.has(symbolId(file, name))) return { file, name }
      for (const item of exported) {
        const target = item.name === '*' && item.from !== null ? moduleFile(item.from, file) : null
        const found = target && declaredAt(target, name, seen)
        if (found) return found
      }
      return null
    }

    /** The files whose classes a file can know about: its imports, and what those pass on. */
    const reachable = (file: string): Set<string> => {
      const found = new Set([file])
      const follow = (from: string, sources: Array<string | null>) => {
        for (const source of sources) {
          const target = source && moduleFile(source, from)
          if (!target || found.has(target)) continue
          found.add(target)
          follow(target, files.get(target)?.reExports.map((item) => item.from) ?? [])
        }
      }
      follow(file, files.get(file)?.modules ?? [])
      return found
    }

    const links = new Map<string, Edge>()
    for (const [file, { usages }] of files) {
      let nearby: Set<string> | undefined
      for (const usage of usages) {
        let target: { file: string; name: string } | null
        if (usage.owner === '?') {
          // Only certain when a single class this file can see has a method with that name
          nearby ??= reachable(file)
          const owners = [...nearby].filter((other) =>
            Object.values(files.get(other)?.methods ?? {}).some((names) => names.includes(usage.name))
          )
          target = owners.length === 1 ? { file: owners[0], name: usage.name } : null
        } else {
          const start = usage.from === null ? file : moduleFile(usage.from, file)
          target = start ? declaredAt(start, usage.owner ?? usage.name) : null
          if (target && usage.owner) {
            const known = files.get(target.file)?.methods[target.name]?.includes(usage.name)
            target = known ? { file: target.file, name: usage.name } : null
          }
        }
        if (!target || !symbols.has(symbolId(target.file, target.name))) continue

        const caller = usage.by && symbolId(file, usage.by)
        const from = caller && symbols.has(caller) ? caller : `file:${file}`
        const to = symbolId(target.file, target.name)
        if (from === to) continue
        const pair = `${from}\0${to}`
        const known = links.get(pair)
        if (known && (known.kind === 'calls' || !usage.call)) continue
        links.set(pair, {
          from,
          to,
          kind: usage.call ? 'calls' : 'depends_on',
          source: 'derived',
          resolved: true,
          evidence: [
            { kind: 'static', file, line_start: usage.line, line_end: usage.line, parser: 'typescript', provenance: 'parsed' },
          ],
        })
      }
    }
    return [...links.values()]
  }
}
