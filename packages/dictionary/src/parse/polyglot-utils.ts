/**
 * Shared comment/string masking, line lookup, and brace-block extraction helpers
 * for zero-dependency polyglot static parsers (Dart, Java, Kotlin, Go).
 */

export function lineNumberAt(content: string, index: number): number {
  let line = 1
  for (let i = 0; i < index && i < content.length; i++) {
    if (content.charCodeAt(i) === 10) line++
  }
  return line
}

/**
 * Replaces comments and string literals with spaces while preserving line numbers and indices.
 */
export function maskCommentsAndStrings(
  content: string,
  options: { allowHashComments?: boolean; allowBacktickStrings?: boolean; allowTripleQuotes?: boolean } = {}
): string {
  const out = content.split('')
  const len = content.length
  let i = 0

  const blankRange = (start: number, end: number) => {
    for (let k = start; k < end; k++) {
      if (out[k] !== '\n') out[k] = ' '
    }
  }

  while (i < len) {
    const ch = content[i]
    const next = i + 1 < len ? content[i + 1] : ''

    // Single-line // comment
    if (ch === '/' && next === '/') {
      const start = i
      i += 2
      while (i < len && content[i] !== '\n') i++
      blankRange(start, i)
      continue
    }

    // Optional # comment
    if (options.allowHashComments && ch === '#') {
      const start = i
      while (i < len && content[i] !== '\n') i++
      blankRange(start, i)
      continue
    }

    // Block /* ... */ comment
    if (ch === '/' && next === '*') {
      const start = i
      i += 2
      while (i < len && !(content[i] === '*' && content[i + 1] === '/')) i++
      i = Math.min(len, i + 2)
      blankRange(start, i)
      continue
    }

    // Optional triple quotes """...""" or '''...'''
    if (options.allowTripleQuotes && (content.startsWith('"""', i) || content.startsWith("'''", i))) {
      const quote = content.slice(i, i + 3)
      const start = i
      i += 3
      while (i < len && !content.startsWith(quote, i)) {
        if (content[i] === '\\') i += 2
        else i++
      }
      i = Math.min(len, i + 3)
      blankRange(start, i)
      continue
    }

    // Optional raw/template backtick string `...`
    if (options.allowBacktickStrings && ch === '`') {
      const start = i
      i++
      while (i < len && content[i] !== '`') i++
      i = Math.min(len, i + 1)
      blankRange(start, i)
      continue
    }

    // Quoted strings "..." or '...'
    if (ch === '"' || ch === "'") {
      const quote = ch
      const start = i
      i++
      while (i < len && content[i] !== quote && content[i] !== '\n') {
        if (content[i] === '\\') i += 2
        else i++
      }
      if (i < len && content[i] === quote) i++
      blankRange(start, i)
      continue
    }

    i++
  }

  return out.join('')
}

/**
 * Finds the matching closing brace index '}' for the '{' at openBraceIdx.
 */
export function findMatchingBrace(masked: string, openBraceIdx: number): number {
  let depth = 0
  for (let i = openBraceIdx; i < masked.length; i++) {
    const ch = masked[i]
    if (ch === '{') depth++
    else if (ch === '}') {
      depth--
      if (depth === 0) return i
    }
  }
  return masked.length - 1
}

/**
 * Strips unbalanced braces/parens before matching declarations inside a masked slice.
 */
export function normalizeEndpointPath(raw: string): string {
  const cleaned = raw.trim().replace(/^['"`]|['"`]$/g, '')
  if (!cleaned) return '/'
  if (/^https?:\/\//i.test(cleaned)) {
    try {
      return new URL(cleaned).pathname || '/'
    } catch {
      return cleaned
    }
  }
  return cleaned.startsWith('/') ? cleaned : `/${cleaned}`
}
