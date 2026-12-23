import type { ClaimRecord } from '../model/claim'
import type { FileNode, Node, SymbolNode } from '../model/node-types'
import { JsonlStore } from '../store/jsonl'
import { relatedWords } from './related'
import { fileWords, queryWords, SECTION_LINES, stem, WORD, wordsIn } from './words'

export type ClaimItem = ClaimRecord & { kind: 'claim'; text: string }
export type SearchItem = Node | ClaimItem

export interface SearchHit {
  item: SearchItem
  score: number
  /** The words from the question that were found. */
  matched: string[]
}

const TEST_FILE = /(?:^|\/)(?:tests?|__tests__|spec|e2e)\/|\.(?:test|spec)\.\w+$|(?:^|\/)test_[^/]+$|_test\.\w+$/
const SUPPORT_FILE = /(?:^|\/)(?:esc-audit-[^/]+|fixtures|bench|examples?)\//
/** Below this share of the best score, a result is only noise. */
const WEAKEST = 0.12
/** How much of a matching test's score goes to the code it tests. */
const TESTED = 1
/** One file must not fill the whole list. */
const PER_FILE = 3

/** How much a match counts, by where it is. Each place counts once, however often the word is repeated. */
const WEIGHT = { fileName: 2, folder: 0.3, declared: 1, text: 1.5, section: 1.5 }

/** How much a word counts that was not in the question itself. */
const GIVEN = 0.5
const KNOWN = 0.6
/** How much of the score depends on finding every word that was asked for. */
const COVERED = 0.3

type Counts = Map<string, number>
type Place = keyof typeof WEIGHT
type Places = Partial<Record<Place, Counts>>

const countIn = (text: string): Counts => {
  const counts: Counts = new Map()
  for (const word of wordsIn(text)) counts.set(word, (counts.get(word) ?? 0) + 1)
  return counts
}

const together = (sections: Counts[]): Counts => {
  const counts: Counts = new Map()
  for (const section of sections) for (const [word, count] of section) counts.set(word, (counts.get(word) ?? 0) + count)
  return counts
}

const fileOf = (item: SearchItem): string | undefined => {
  const { file, sourceFile, schemaReference } = item as { file?: string; sourceFile?: string; schemaReference?: string }
  return (file ?? sourceFile ?? schemaReference)?.replace(/\\/g, '/')
}

/** The text of anything that is not code: decisions, claims, rules, tasks and so on. */
function textOf(item: SearchItem): string {
  const skip = new Set(['source', 'hash', 'evidence', 'detailedSteps', 'mermaid'])
  const collect = (value: unknown): string => {
    if (typeof value === 'string') return value
    if (Array.isArray(value)) return value.map(collect).join(' ')
    if (value && typeof value === 'object') {
      return Object.entries(value)
        .filter(([key]) => !skip.has(key))
        .map(([, inner]) => collect(inner))
        .join(' ')
    }
    return ''
  }
  return collect(item)
}

/** Names declared inside a function are details of that function, not places to look. */
function withoutInnerNames(file: string, symbols: SymbolNode[]): SymbolNode[] {
  // Test bodies have no name of their own, so what they declare looks like it belongs to the file
  if (TEST_FILE.test(file)) symbols = symbols.filter((s) => s.symbolKind !== 'variable')
  const bodies = symbols.filter((s) => s.symbolKind === 'function' || s.symbolKind === 'method')
  return symbols.filter(
    (s) =>
      !bodies.some(
        (body) => body !== s && body.startLine <= s.startLine && s.endLine <= body.endLine && (body.endLine - body.startLine > s.endLine - s.startLine || s.symbolKind === 'variable')
      )
  )
}

/**
 * Finds the code, notes and decisions a question is about. Every search in Esc uses this,
 * so the command line and AI tools give the same answers.
 */
export class GraphSearch {
  constructor(
    private readonly root: string,
    private readonly store: JsonlStore = new JsonlStore(root)
  ) {}

  /** `related` holds other words for the same thing, from someone who knows what is meant. */
  search(question: string, limit = 40, related: string[] = []): SearchHit[] {
    const words = queryWords(question)
    if (words.length === 0) return []
    const spoken = question.match(WORD) ?? []
    // "log in" also finds login
    const joined = new Set(spoken.slice(1).map((word, index) => stem((spoken[index] + word).toLowerCase())))
    const exact = new Set(spoken.map((word) => word.toLowerCase()))

    const files = new Map<string, FileNode>()
    const members = new Map<string, SearchItem[]>()
    const others: SearchItem[] = []
    const items: SearchItem[] = [
      ...this.store.getNodes(),
      ...this.store.getClaims().map((claim): ClaimItem => ({
        ...claim,
        kind: 'claim',
        text: `${claim.predicate}: ${typeof claim.value === 'string' ? claim.value : JSON.stringify(claim.value ?? '')}`,
      })),
    ]
    for (const item of items) if (item.kind === 'file') files.set(item.path.replace(/\\/g, '/'), item)
    for (const item of items) {
      if (item.kind === 'file') continue
      const file = fileOf(item)
      const inFile = file && files.has(file) ? (members.get(file) ?? []) : others
      inFile.push(item)
      if (file && inFile !== others) members.set(file, inFile)
    }

    // 1. What each file and note says
    const contents = fileWords(this.root).load() ?? {}
    const documents: Array<{ item: SearchItem; file?: string; places: Places; sections: Counts[] }> = []
    for (const [file, node] of files) {
      const own = members.get(file) ?? []
      const names = withoutInnerNames(file, own.filter((item): item is SymbolNode => item.kind === 'symbol'))
      members.set(file, [...names, ...own.filter((item) => item.kind !== 'symbol')])
      const sections = (contents[file]?.value ?? []).map((words): Counts => new Map(Object.entries(words)))
      const slash = file.lastIndexOf('/') + 1
      documents.push({
        item: node,
        file,
        sections,
        places: {
          fileName: countIn(file.slice(slash).replace(/\.\w+$/, '')),
          folder: countIn(file.slice(0, slash)),
          declared: countIn(names.map((symbol) => symbol.name).join(' ')),
          text: sections.length > 0 ? together(sections) : countIn(textOf(node)),
        },
      })
    }
    for (const item of others) {
      const text = countIn(textOf(item))
      documents.push({ item, places: { text }, sections: [text] })
    }

    // 2. Words found in few places say more than words found everywhere
    const share = new Map<string, number>()
    if (related.length > 0) for (const word of queryWords(related.join(' '))) share.set(word, GIVEN)
    else for (const word of relatedWords(words)) share.set(word, KNOWN)
    for (const word of [...words, ...joined]) share.set(word, 1)
    const terms = [...share].flatMap(([word, part]) => {
      const found = documents.filter(({ places }) => Object.values(places).some((counts) => counts.has(word))).length
      if (found === 0 && !words.includes(word)) return []
      return [{ word, value: part * Math.log(1 + (documents.length - found + 0.5) / (found + 0.5)), asked: words.includes(word) }]
    })
    const possible = terms.filter((term) => term.asked).reduce((sum, term) => sum + term.value, 0)
    const sizeOf = (counts?: Counts) => [...(counts?.values() ?? [])].reduce((sum, n) => sum + n, 0)
    const average = documents.reduce((sum, { places }) => sum + sizeOf(places.text), 0) / documents.length || 1

    const wantsTests = /\b(?:tests?|specs?|coverage)\b/i.test(question)
    const score = (places: Places, file?: string) => {
      let total = 0
      let covered = 0
      const matched: string[] = []
      const size = sizeOf(places.text)
      for (const { word, value, asked } of terms) {
        let strength = 0
        for (const [place, counts] of Object.entries(places) as Array<[Place, Counts]>) {
          const count = counts.get(word)
          if (!count) continue
          // A long file mentions many things, so a word in it says less
          const doubt = place === 'text' ? 3 * (0.25 + (0.75 * size) / average) : place === 'section' ? 3 : 0
          strength += (WEIGHT[place] * count) / (count + doubt)
        }
        if (strength === 0) continue
        total += value * strength
        if (asked) covered += value
        matched.push(word)
      }
      total *= 1 - COVERED + (COVERED * covered) / (possible || 1)
      if (file && SUPPORT_FILE.test(file)) total *= 0.4
      else if (file && TEST_FILE.test(file)) total *= wantsTests ? 0.7 : 0.4
      return { total, matched }
    }

    // 3. Files and notes first, then the best places inside each file
    const scores = documents.map(({ places, file }) => score(places, file))
    if (!wantsTests) this.creditTestedCode(documents, scores)
    const hits: SearchHit[] = []
    documents.forEach(({ item, file, sections }, index) => {
      const own = scores[index]
      if (own.total === 0) return
      hits.push({ item, score: own.total, matched: own.matched })
      if (!file) return

      const seen = new Set<string>()
      const inside = (members.get(file) ?? [])
        .map((member) => {
          const name = String((member as { name?: string }).name ?? '')
          const label = member.kind === 'route' ? `${member.method} ${member.path}` : name || textOf(member)
          const line = (member as { startLine?: number }).startLine
          const section = line ? sections[Math.floor((line - 1) / SECTION_LINES)] : undefined
          const match = score({ declared: countIn(label), ...(section && { section }) })
          const named = exact.has(name.toLowerCase()) && (spoken.length === 1 || /[a-z][A-Z]/.test(name))
          return { member, name, match, named }
        })
        .filter(({ match }) => match.total > 0)
        .sort((a, b) => Number(b.named) - Number(a.named) || b.match.total - a.match.total)
      for (const { member, name, match, named } of inside) {
        if (seen.size >= PER_FILE) break
        // A flow and a component repeat the function they were read from
        if (name && seen.has(name)) continue
        seen.add(name || member.id)
        hits.push({
          item: member,
          score: named ? own.total + match.total * 2 : own.total * 0.5 + match.total * 0.4,
          matched: match.matched,
        })
      }
    })

    hits.sort((a, b) => b.score - a.score || a.item.id.localeCompare(b.item.id))
    const best = hits[0]?.score ?? 0
    return hits.filter((hit) => hit.score >= best * WEAKEST).slice(0, limit)
  }

  /** Tests describe in plain words what code does, so a matching test also points to the code it uses. */
  private creditTestedCode(documents: Array<{ item: SearchItem; file?: string }>, scores: Array<{ total: number }>): void {
    const position = new Map(documents.map(({ item }, index) => [item.id, index]))
    const used = new Map<string, Set<string>>()
    for (const edge of this.store.getEdges()) {
      if (edge.kind !== 'calls' && edge.kind !== 'depends_on' && edge.kind !== 'imports') continue
      const from = edge.from.replace(/^\w+:/, '').split('#')[0]
      const to = edge.to.replace(/^\w+:/, '').split('#')[0]
      if (from !== to && TEST_FILE.test(from) && !TEST_FILE.test(to)) used.set(from, (used.get(from) ?? new Set()).add(to))
    }
    const credit = new Map<number, number>()
    for (const [test, targets] of used) {
      const from = position.get(`file:${test}`)
      if (from === undefined || scores[from].total === 0) continue
      const share = (scores[from].total * TESTED) / Math.sqrt(targets.size)
      for (const target of targets) {
        const to = position.get(`file:${target}`)
        // Only strengthens code that matches by itself
        if (to !== undefined && scores[to].total > 0) credit.set(to, Math.max(credit.get(to) ?? 0, share))
      }
    }
    for (const [index, extra] of credit) scores[index].total += extra
  }
}
