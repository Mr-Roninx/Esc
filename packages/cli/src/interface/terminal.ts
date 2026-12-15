/**
 * Esc Terminal Formatting & ANSI Styling Engine
 * Zero external dependencies.
 */

export const ANSI = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  italic: '\x1b[3m',
  underline: '\x1b[4m',
  inverse: '\x1b[7m',

  // Foreground
  black: '\x1b[30m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  magenta: '\x1b[35m',
  cyan: '\x1b[36m',
  white: '\x1b[37m',
  gray: '\x1b[90m',
  brightCyan: '\x1b[96m',
  brightGreen: '\x1b[92m',
  brightYellow: '\x1b[93m',
  brightRed: '\x1b[91m',

  // Background
  bgBlack: '\x1b[40m',
  bgRed: '\x1b[41m',
  bgGreen: '\x1b[42m',
  bgYellow: '\x1b[43m',
  bgBlue: '\x1b[44m',
  bgMagenta: '\x1b[45m',
  bgCyan: '\x1b[46m',
  bgWhite: '\x1b[47m',
}

export function isColorSupported(): boolean {
  if (process.env.NO_COLOR) return false
  if (process.env.FORCE_COLOR) return true
  return Boolean(process.stdout && process.stdout.isTTY)
}

export function stripAnsi(str: string): string {
  return str.replace(/\x1b\[[0-9;]*m/g, '')
}

export function style(str: string, ...codes: string[]): string {
  if (!isColorSupported()) return str
  return `${codes.join('')}${str}${ANSI.reset}`
}

export const c = {
  bold: (s: string) => style(s, ANSI.bold),
  dim: (s: string) => style(s, ANSI.dim),
  cyan: (s: string) => style(s, ANSI.cyan),
  brightCyan: (s: string) => style(s, ANSI.brightCyan),
  green: (s: string) => style(s, ANSI.green),
  brightGreen: (s: string) => style(s, ANSI.brightGreen),
  yellow: (s: string) => style(s, ANSI.yellow),
  brightYellow: (s: string) => style(s, ANSI.brightYellow),
  red: (s: string) => style(s, ANSI.red),
  brightRed: (s: string) => style(s, ANSI.brightRed),
  magenta: (s: string) => style(s, ANSI.magenta),
  blue: (s: string) => style(s, ANSI.blue),
  underline: (s: string) => style(s, ANSI.underline),
  gray: (s: string) => style(s, ANSI.gray),
  white: (s: string) => style(s, ANSI.white),
}

export function badge(
  type: 'pass' | 'warn' | 'fail' | 'info' | 'sync' | 'watch' | 'live',
  text?: string
): string {
  if (!isColorSupported()) {
    return `[${(text ?? type).toUpperCase()}]`
  }
  switch (type) {
    case 'pass':
      return `${ANSI.bold}${ANSI.bgGreen}${ANSI.black} PASS ${ANSI.reset}`
    case 'warn':
      return `${ANSI.bold}${ANSI.bgYellow}${ANSI.black} WARN ${ANSI.reset}`
    case 'fail':
      return `${ANSI.bold}${ANSI.bgRed}${ANSI.white} FAIL ${ANSI.reset}`
    case 'sync':
      return `${ANSI.bold}${ANSI.bgCyan}${ANSI.black} SYNC ${ANSI.reset}`
    case 'watch':
      return `${ANSI.bold}${ANSI.bgBlue}${ANSI.white} WATCH ${ANSI.reset}`
    case 'live':
      return `${ANSI.bold}${ANSI.bgMagenta}${ANSI.white} LIVE ${ANSI.reset}`
    case 'info':
    default:
      return `${ANSI.bold}${ANSI.bgBlack}${ANSI.cyan} INFO ${ANSI.reset}`
  }
}

export interface BoxOptions {
  title?: string
  width?: number
  borderColor?: string
  rounded?: boolean
  padding?: number
}

export function box(content: string, options: BoxOptions = {}): string {
  const rounded = options.rounded ?? true
  const bColor = isColorSupported() ? (options.borderColor ?? ANSI.cyan) : ''
  const rColor = isColorSupported() ? ANSI.reset : ''

  const chars = rounded
    ? { tl: '╭', tr: '╮', bl: '╰', br: '╯', h: '─', v: '│' }
    : { tl: '┌', tr: '┐', bl: '└', br: '┘', h: '─', v: '│' }

  const lines = content.split('\n')
  const contentWidth = Math.max(...lines.map((l) => stripAnsi(l).length))
  const safeTermWidth = Math.max(20, (process.stdout.columns || 80) - 2)
  const minBoxWidth = Math.min(40, safeTermWidth)
  const boxWidth = options.width ?? Math.min(Math.max(contentWidth + 4, minBoxWidth), safeTermWidth)
  const innerWidth = Math.max(10, boxWidth - 2)

  let top = chars.tl
  if (options.title) {
    const titleText = ` ${options.title} `.slice(0, Math.max(0, innerWidth - 1))
    top += chars.h + titleText + chars.h.repeat(Math.max(0, innerWidth - titleText.length - 1))
  } else {
    top += chars.h.repeat(innerWidth)
  }
  top += chars.tr

  const formattedLines = lines.map((line) => {
    const rawLen = stripAnsi(line).length
    const padding = Math.max(0, innerWidth - rawLen - 2)
    return `${bColor}${chars.v}${rColor}  ${line}${' '.repeat(padding)}${bColor}${chars.v}${rColor}`
  })

  const bottom = `${bColor}${chars.bl}${chars.h.repeat(innerWidth)}${chars.br}${rColor}`

  return [`${bColor}${top}${rColor}`, ...formattedLines, bottom].join('\n')
}

export interface TableOptions {
  colWidths?: number[]
  pad?: number
}

export function table(headers: string[], rows: string[][], options: TableOptions = {}): string {
  const numCols = headers.length
  const colWidths: number[] = []

  for (let col = 0; col < numCols; col++) {
    const headerLen = stripAnsi(headers[col] || '').length
    let maxLen = headerLen
    for (const row of rows) {
      const cellLen = stripAnsi(row[col] || '').length
      if (cellLen > maxLen) maxLen = cellLen
    }
    colWidths.push(options.colWidths?.[col] ?? maxLen + 2)
  }

  const bColor = isColorSupported() ? ANSI.gray : ''
  const rColor = isColorSupported() ? ANSI.reset : ''

  // Header
  const headerLine = headers
    .map((h, i) => {
      const pad = colWidths[i] - stripAnsi(h || '').length
      return `${c.bold(c.cyan(h || ''))}${' '.repeat(Math.max(0, pad))}`
    })
    .join(`${bColor}│${rColor} `)

  const separator = colWidths.map((w) => '─'.repeat(w + 1)).join(`${bColor}┼${rColor}`)

  const rowLines = rows.map((row) => {
    const cells: string[] = []
    for (let i = 0; i < numCols; i++) {
      const cell = row[i] ?? ''
      const pad = colWidths[i] - stripAnsi(cell).length
      cells.push(`${cell}${' '.repeat(Math.max(0, pad))}`)
    }
    return cells.join(`${bColor}│${rColor} `)
  })

  return [headerLine, `${bColor}${separator}${rColor}`, ...rowLines].join('\n')
}

export function banner(version: string = '1.3.0', projectId?: string): string {
  const logo = [
    `${c.brightCyan(' ███████╗███████╗ ██████╗')}`,
    `${c.brightCyan(' ██╔════╝██╔════╝██╔════╝')}`,
    `${c.brightCyan(' █████╗  ███████╗██║     ')}   ${c.bold('ESC')} ${c.dim(`v${version}`)} — ${c.yellow('Engineering Session Context')}`,
    `${c.brightCyan(' ██╔══╝  ╚════██║██║     ')}   ${c.dim('3D Knowledge Graph & Living Memory Engine')}`,
    `${c.brightCyan(' ███████╗███████║╚██████╗')}   ${projectId ? c.gray(`Project: ${c.white(projectId)}`) : ''}`,
    `${c.brightCyan(' ╚══════╝╚══════╝ ╚═════╝')}`,
  ].join('\n')

  return logo
}
