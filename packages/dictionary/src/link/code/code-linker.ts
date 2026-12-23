import { FileCache } from '../../core/file-cache'
import type { Edge } from '../../model/edge-types'
import type { CodeFacts } from './facts'
import { languageOf, readCode, symbolIdOf } from './index'
import { CodeResolver } from './resolver'

export const codeCache = (root: string) => new FileCache<CodeFacts>(root, 'code', 1, readCode)

/** Links functions and classes of Python, Go, Java, Kotlin and Dart to the ones they use. */
export function findCodeLinks(
  files: Map<string, CodeFacts>,
  symbols: Set<string>,
  resolveImport: (source: string, fromFile: string) => string[]
): Edge[] {
  const resolver = new CodeResolver(files, resolveImport)
  const links = new Map<string, Edge>()
  for (const [file, { uses }] of files) {
    for (const use of uses) {
      const target = resolver.target(file, use.value, use.call)
      if (!target) continue
      const to = symbolIdOf(target.file, target.item)
      const caller = use.by && symbolIdOf(file, { name: use.by })
      const from = caller && symbols.has(caller) ? caller : `file:${file}`
      if (from === to || !symbols.has(to)) continue
      const pair = `${from}\0${to}`
      const known = links.get(pair)
      if (known && (known.kind === 'calls' || !use.call)) continue
      links.set(pair, {
        from,
        to,
        kind: use.call ? 'calls' : 'depends_on',
        source: 'derived',
        resolved: true,
        evidence: [
          { kind: 'static', file, line_start: use.line, line_end: use.line, parser: languageOf(file), provenance: 'parsed' },
        ],
      })
    }
  }
  return [...links.values()]
}
