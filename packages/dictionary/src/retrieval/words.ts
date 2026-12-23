import { FileCache } from '../core/file-cache'

/** A word in any language. */
export const WORD = /\p{L}[\p{L}\p{M}\p{N}]*/gu

/** Words that say nothing about which code is meant. */
const COMMON = new Set(
  `a about after all also am an and any are as at be been before both but by can could did do does doing done each
  find for from get give goes had has have how i if in into is it its just let like make me my need no not of off on once one or our
  out over please put same she should show so some such than that the their them then there these they this those to
  too under until up us use used uses using very want was way we were what when where which while who why will with
  without would you your another other thing something anything everything someone because whether add change fix update`.split(/\s+/)
)

/** Reduces a word to a common form, so "hashed", "hashes" and "hashing" all match "hash". */
export function stem(word: string): string {
  let result = word
  if (/ies$/.test(result) && result.length > 4) result = result.slice(0, -3) + 'y'
  else if (/(?:s|x|z|ch|sh)es$/.test(result)) result = result.slice(0, -2)
  else if (/[^su]s$/.test(result) && result.length > 3) result = result.slice(0, -1)

  const base = result.replace(/(?:ing|ed)$/, '')
  if (base !== result && base.length >= 3 && /[aeiouy]/.test(base)) {
    result = base.replace(/([^aeiouls])\1$/, '$1')
  }
  return result.length > 4 ? result.replace(/e$/, '') : result
}

/** The words in a piece of text or code. A name such as loadKeys gives "load", "keys" and "loadkeys". */
export function wordsIn(text: string): string[] {
  const words: string[] = []
  for (const [name] of text.matchAll(WORD)) {
    const parts = name
      .replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, '$1 $2')
      .replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, '$1 $2')
      .toLowerCase()
      .split(' ')
      .filter((part) => part.length > 1)
    words.push(...parts.map(stem))
    if (parts.length > 1) words.push(stem(name.toLowerCase()))
  }
  return words
}

/** What someone is asking for: the words that matter, without the common ones. */
export function queryWords(text: string): string[] {
  const all = text.match(WORD) ?? []
  const useful = all.filter((word) => word.length > 1 && !COMMON.has(word.toLowerCase()))
  return [...new Set(wordsIn((useful.length > 0 ? useful : all).join(' ')))]
}

const NOT_TEXT = /\.(?:json|jsonl|lock|svg|map|snap)$|\.min\.\w+$|-lock\.\w+$/
const HASH_COMMENTS = /\.(?:py|sh|rb|ya?ml|toml|tf)$|(?:^|\/)Dockerfile/
const LARGEST_FILE = 1_000_000

/** How many lines are counted together, so an answer inside a long file can still be found. */
export const SECTION_LINES = 40

/**
 * Counts the words in each section of a file. Comments and messages are written for people, so
 * they say more about what code is for than the names inside it, and count more.
 */
export function countWords(file: string, content: string): Array<Record<string, number>> {
  if (NOT_TEXT.test(file) || content.length > LARGEST_FILE) return []
  // Using a module does not make a file about that module
  const text = content.replace(/^[ \t]*(?:import|export)\b[^;'"]*?\bfrom\s*['"][^'"]+['"]/gm, (line) => line.replace(/[^\n]/g, ' '))
  const sections: Array<Map<string, number>> = []

  const count = (part: string, line: number, weight: number) => {
    part.split('\n').forEach((piece, offset) => {
      const index = Math.floor((line + offset) / SECTION_LINES)
      while (sections.length <= index) sections.push(new Map())
      for (const word of wordsIn(piece)) {
        // Longer "words" are generated values or keys
        if (word.length <= 30) sections[index].set(word, (sections[index].get(word) ?? 0) + weight)
      }
    })
  }
  const pattern = HASH_COMMENTS.test(file)
    ? /(#.*|"""[\s\S]*?""")|("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*')|(\p{L}[\p{L}\p{N}_]*)/gu
    : /(\/\*[\s\S]*?\*\/|\/\/.*)|("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`)|(\p{L}[\p{L}\p{N}_]*)/gu
  let line = 0
  let position = 0
  for (const match of text.matchAll(pattern)) {
    for (; position < match.index; position++) if (text[position] === '\n') line++
    const [, comment, message, name] = match
    if (comment) count(comment, line, 3)
    else if (message) count(message, line, 2)
    else count(name, line, 1)
  }
  return sections.map((words) => Object.fromEntries(words))
}

/** The words of every file, kept up to date when the project is synced. */
export const fileWords = (root: string) => new FileCache(root, 'words', 3, countWords)
