export type Language = 'python' | 'go' | 'java' | 'kotlin' | 'dart'

export interface Token {
  kind: 'name' | 'punct' | 'string' | 'number'
  text: string
  line: number
  start: number
  end: number
}

const PUNCTUATION = [
  '...', '?..', '..<', '!==', '===', '**=', '//=', '<<=', '>>>', '??=', '...?',
  '?.', '::', '=>', '->', '!!', '..', ':=', '==', '!=', '<=', '>=', '&&', '||', '??', '?:',
  '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '++', '--', '<-', '**', '~/',
].sort((a, b) => b.length - a.length)

const ONLY_IN: Record<string, Language[]> = {
  '?:': ['kotlin'], '?..': ['dart'], '...?': ['dart'], '~/': ['dart'], '!!': ['kotlin'], '<-': ['go'], ':=': ['go', 'python'],
  '//=': ['python'], '**': ['python'], '**=': ['python'], '??': ['dart'], '??=': ['dart'], '?.': ['kotlin', 'dart'],
  '++': ['go', 'java', 'kotlin', 'dart'], '--': ['go', 'java', 'kotlin', 'dart'], '..<': ['kotlin'], '>>>': [],
}

const isNameStart = (c: string) => /[\p{L}_$]/u.test(c)
const isNamePart = (c: string) => /[\p{L}\p{N}_$]/u.test(c)
const PAIRS: Record<string, string> = { '(': ')', '[': ']', '{': '}' }

/**
 * Splits code into words and signs, without comments. Code inside a string, such as `${name}`,
 * is included. Python blocks get braces, and line ends that finish a statement get a `;`.
 */
export function tokenize(code: string, language: Language): Token[] {
  const out: Token[] = []
  const open: string[] = []
  const indents = [0]
  let line = 1
  let i = 0

  const push = (kind: Token['kind'], text: string, start = i, end = i, at = line) => out.push({ kind, text, line: at, start, end })
  const last = () => out[out.length - 1]

  /** Reads until `close`, or to the end of the text. */
  const readCode = (close?: string): void => {
    const depth = open.length
    while (i < code.length) {
      const c = code[i]
      if (close && open.length === depth && c === close) return
      if (c === '\n') {
        i++
        endLine()
        line++
        if (language === 'python' && open.length === 0) indent()
        continue
      }
      if (c === '\\' && code[i + 1] === '\n') {
        i += 2
        line++
        continue
      }
      if (/\s/.test(c)) {
        i++
        continue
      }
      if (language === 'python' ? c === '#' : code.startsWith('//', i)) {
        while (i < code.length && code[i] !== '\n') i++
        continue
      }
      if (language !== 'python' && code.startsWith('/*', i)) {
        skipBlockComment()
        continue
      }
      if (readString()) continue
      if (language === 'kotlin' && c === '`') {
        const end = code.indexOf('`', i + 1)
        if (end > 0) {
          push('name', code.slice(i + 1, end), i, end + 1)
          i = end + 1
          continue
        }
      }
      if (isNameStart(c)) {
        const start = i
        while (i < code.length && isNamePart(code[i])) i++
        push('name', code.slice(start, i), start, i)
        continue
      }
      if (/\d/.test(c)) {
        const start = i
        while (i < code.length && (/[\w]/.test(code[i]) || (code[i] === '.' && /\d/.test(code[i + 1] ?? '')))) i++
        push('number', code.slice(start, i), start, i)
        continue
      }
      const sign = PUNCTUATION.find((p) => code.startsWith(p, i) && (!ONLY_IN[p] || ONLY_IN[p].includes(language))) ?? c
      if (PAIRS[sign]) open.push(sign)
      else if (sign === ')' || sign === ']' || sign === '}') {
        // Go ends the last statement of a one-line block without a sign
        if (open.length > 0) open.pop()
      }
      push('punct', sign, i, i + sign.length)
      i += sign.length
    }
  }

  const skipBlockComment = () => {
    let depth = 0
    while (i < code.length) {
      if (code.startsWith('/*', i)) {
        // Java and Go comments do not nest
        depth = language === 'java' || language === 'go' ? 1 : depth + 1
        i += 2
      } else if (code.startsWith('*/', i)) {
        i += 2
        if (--depth === 0) return
      } else {
        if (code[i] === '\n') line++
        i++
      }
    }
  }

  const readString = (): boolean => {
    const from = i
    let raw = false
    let filled = language === 'kotlin' || language === 'dart'
    let at = i
    if (language === 'python') {
      const prefix = /^[rbuftRBUFT]{1,2}(?=['"])/.exec(code.slice(i, i + 3))?.[0] ?? ''
      raw = /r/i.test(prefix)
      filled = /[ft]/i.test(prefix)
      at += prefix.length
    } else if (language === 'dart' && c2('r') && (code[i + 1] === "'" || code[i + 1] === '"') && !isNamePart(code[i - 1] ?? ' ')) {
      raw = true
      filled = false
      at++
    }
    const quote = code[at]
    if (quote === '`' && language === 'go') raw = true
    else if (quote !== '"' && quote !== "'") return false
    const triple = language !== 'go' && quote !== '`' && code.startsWith(quote.repeat(3), at) && !(language !== 'python' && language !== 'dart' && quote === "'")
    const end = triple ? quote.repeat(3) : quote
    const multiline = triple || quote === '`'
    if (triple && language === 'kotlin') raw = true
    const startLine = line
    i = at + end.length
    const text = i
    push('string', '', from, i, startLine)
    const token = last()
    while (i < code.length && !code.startsWith(end, i)) {
      if (code[i] === '\\' && (!raw || language === 'python')) {
        if (code[i + 1] === '\n') line++
        i += 2
      } else if (code[i] === '\n') {
        if (!multiline) break
        line++
        i++
      } else if (filled && language === 'python' && code[i] === '{') {
        if (code[i + 1] === '{') i += 2
        else inside(1)
      } else if (filled && language !== 'python' && code[i] === '$' && code[i + 1] === '{') {
        inside(2)
      } else if (filled && language !== 'python' && code[i] === '$' && isNameStart(code[i + 1] ?? '') && code[i + 1] !== '$') {
        i++
        const start = i
        while (i < code.length && isNamePart(code[i]) && code[i] !== '$') i++
        push('punct', '${', start, start)
        push('name', code.slice(start, i), start, i)
        push('punct', '$}', i, i)
      } else i++
    }
    token.text = code.slice(text, i)
    if (code.startsWith(end, i)) {
      // A raw string may end in more quotes than it needs: """"quoted""""
      while (triple && language === 'kotlin' && code[i + 3] === '"') i++
      i += end.length
    }
    token.end = i
    return true
  }
  const c2 = (letter: string) => code[i] === letter

  /** Code inside a string. */
  const inside = (skip: number) => {
    push('punct', '${')
    i += skip
    open.push('${')
    readCode('}')
    open.pop()
    if (code[i] === '}') i++
    push('punct', '$}')
  }

  const endLine = () => {
    const previous = last()
    if (!previous || previous.text === ';') return
    const inner = open[open.length - 1]
    if (language === 'python') {
      if (open.length === 0) push('punct', ';')
    } else if (language === 'go') {
      const ends =
        previous.kind !== 'punct'
          ? !GO_CONTINUES.has(previous.text) || previous.kind !== 'name'
          : [')', ']', '}', '++', '--'].includes(previous.text)
      if (ends) push('punct', ';')
    } else if (language === 'kotlin' && (inner === undefined || inner === '{' || inner === '${')) {
      const rest = /^(?:\s|\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)*/.exec(code.slice(i, i + 4000))![0].length
      const next = code.slice(i + rest, i + rest + 12)
      const continues = /^(?:\.(?!\.)|\?\.|\?:|::|&&|\|\||:|=(?!=)|->|\{|\)|,|(?:else|catch|finally|by|where|as|get\(|set\()(?![\w]))/.test(next)
      const open_ = previous.kind === 'punct' && ![')', ']', '}', '++', '--', '!!', '?', '>', '*', '$}'].includes(previous.text)
      const property = /^(?:get|set)\s*\(/.test(next)
      if ((!continues || property) && !open_) push('punct', ';')
    }
  }

  const indent = () => {
    let at = i
    let width = 0
    while (code[at] === ' ' || code[at] === '\t' || code[at] === '\f') {
      width = code[at] === '\t' ? width + 8 - (width % 8) : width + 1
      at++
    }
    if (at >= code.length || code[at] === '\n' || code[at] === '\r' || code[at] === '#') return
    if (width > indents[indents.length - 1]) {
      indents.push(width)
      push('punct', '{')
    }
    while (width < indents[indents.length - 1]) {
      indents.pop()
      push('punct', '}')
    }
  }

  readCode()
  if (last() && last().text !== ';' && language !== 'java' && language !== 'dart') push('punct', ';')
  while (language === 'python' && indents.pop()) push('punct', '}')
  return out
}

const GO_CONTINUES = new Set([
  'case', 'chan', 'const', 'default', 'defer', 'else', 'for', 'func', 'go', 'goto', 'if', 'import', 'interface', 'map',
  'package', 'range', 'select', 'struct', 'switch', 'type', 'var',
])

/** For every opening bracket, the position of the one that closes it, and the other way round. */
export function matchBrackets(tokens: Token[]): Int32Array {
  const match = new Int32Array(tokens.length).fill(-1)
  const stack: number[] = []
  const closes: Record<string, string> = { ')': '(', ']': '[', '}': '{', '$}': '${' }
  tokens.forEach((token, at) => {
    if (token.kind !== 'punct') return
    if (PAIRS[token.text] || token.text === '${') stack.push(at)
    else if (closes[token.text]) {
      // Skip over brackets that were never closed, so one mistake does not spoil the whole file
      for (let k = stack.length - 1; k >= 0; k--) {
        if (tokens[stack[k]].text !== closes[token.text]) continue
        const from = stack[k]
        stack.length = k
        match[from] = at
        match[at] = from
        break
      }
    }
  })
  for (const from of stack) match[from] = tokens.length
  return match
}
