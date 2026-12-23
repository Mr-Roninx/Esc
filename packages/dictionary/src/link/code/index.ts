import type { SymbolNode } from '../../model/node-types'
import { DartReader } from './dart'
import type { CodeFacts, Declaration } from './facts'
import { GoReader } from './go'
import { JavaReader } from './java'
import { KotlinReader } from './kotlin'
import { PythonReader } from './python'
import type { Language } from './tokens'

const LANGUAGES: Record<string, Language> = { py: 'python', go: 'go', java: 'java', kt: 'kotlin', kts: 'kotlin', dart: 'dart' }
const READERS = { python: PythonReader, go: GoReader, java: JavaReader, kotlin: KotlinReader, dart: DartReader }

export const CODE_FILE = /\.(?:py|go|java|kts?|dart)$/

export function languageOf(file: string): Language {
  return LANGUAGES[file.slice(file.lastIndexOf('.') + 1)]
}

/** Files read for their symbols, until the linker asks for the same ones. */
const justRead = new Map<string, { content: string; facts: CodeFacts }>()

/** Reads what a Python, Go, Java, Kotlin or Dart file declares and uses. */
export function readCode(file: string, content: string): CodeFacts {
  const known = justRead.get(file)
  justRead.delete(file)
  if (known?.content === content) return known.facts
  const language = languageOf(file)
  return new READERS[language](content, language).read()
}

const SYMBOL_KINDS: Partial<Record<Declaration['kind'], SymbolNode['symbolKind']>> = {
  class: 'class', interface: 'interface', enum: 'enum', type: 'type', function: 'function', method: 'method', variable: 'variable',
}

export function symbolIdOf(file: string, declaration: Pick<Declaration, 'name' | 'owner'>): string {
  return `symbol:${file}#${declaration.owner ? `${declaration.owner}.` : ''}${declaration.name}`
}

/** The functions, classes, methods and top-level variables of a file. */
export function codeSymbols(file: string, content: string): SymbolNode[] {
  const facts = readCode(file, content)
  justRead.set(file, { content, facts })
  const symbols = new Map<string, SymbolNode>()
  for (const item of facts.declarations) {
    const symbolKind = SYMBOL_KINDS[item.kind]
    const id = symbolIdOf(file, item)
    if (!symbolKind || symbols.has(id)) continue // Overloads share one entry
    symbols.set(id, {
      kind: 'symbol',
      id,
      name: item.owner && languageOf(file) === 'python' ? `${item.owner}.${item.name}` : item.name,
      symbolKind,
      signature: item.signature,
      file,
      startLine: item.line,
      endLine: item.endLine,
      source: 'parsed',
    })
  }
  return [...symbols.values()]
}
