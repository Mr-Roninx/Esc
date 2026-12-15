import { describe, it, expect } from 'vitest'
import { stripAnsi, box, table, badge, banner } from '../packages/cli/src/interface/terminal'
import {
  levenshteinDistance,
  findClosestCommand,
} from '../packages/cli/src/interface/fuzzy'
import { renderCrossPlaneDiagram } from '../packages/cli/src/interface/visualizer'
import { CliDispatcher } from '../packages/cli/src/interface/dispatcher'
import { createDefaultDispatcher } from '../packages/cli/src/interface/index'

describe('CLI Interface Engine', () => {
  describe('Terminal Formatting & Styling (terminal.ts)', () => {
    it('strips ANSI escape codes cleanly', () => {
      const colored = `\x1b[36mHello\x1b[0m \x1b[1mWorld\x1b[0m`
      expect(stripAnsi(colored)).toBe('Hello World')
    })

    it('renders a formatted box with title and borders', () => {
      const content = 'Test Content inside box'
      const rendered = box(content, { title: 'TEST TITLE', rounded: true, width: 40 })
      const plain = stripAnsi(rendered)

      expect(plain).toContain('╭')
      expect(plain).toContain('TEST TITLE')
      expect(plain).toContain('Test Content inside box')
      expect(plain).toContain('╰')
    })

    it('renders aligned columnar tables', () => {
      const headers = ['Command', 'Description']
      const rows = [
        ['blast', 'Compute blast radius'],
        ['sync', 'Synchronize AST graph'],
      ]
      const rendered = table(headers, rows)
      const plain = stripAnsi(rendered)

      expect(plain).toContain('Command')
      expect(plain).toContain('Description')
      expect(plain).toContain('blast')
      expect(plain).toContain('Compute blast radius')
      expect(plain).toContain('─')
    })

    it('renders status badges', () => {
      expect(stripAnsi(badge('pass'))).toBe('[PASS]')
      expect(stripAnsi(badge('warn'))).toBe('[WARN]')
      expect(stripAnsi(badge('fail'))).toBe('[FAIL]')
      expect(stripAnsi(badge('sync'))).toBe('[SYNC]')
      expect(stripAnsi(badge('watch'))).toBe('[WATCH]')
    })

    it('generates the Esc ASCII logo banner', () => {
      const rendered = banner('1.3.0', 'proj-test')
      const plain = stripAnsi(rendered)
      expect(plain).toContain('ESC')
      expect(plain).toContain('v1.3.0')
      expect(plain).toContain('proj-test')
    })
  })

  describe('Fuzzy Typo Matcher (fuzzy.ts)', () => {
    it('calculates Levenshtein distance accurately', () => {
      expect(levenshteinDistance('blast', 'blast')).toBe(0)
      expect(levenshteinDistance('blast', 'blst')).toBe(1)
      expect(levenshteinDistance('doctor', 'docter')).toBe(1)
      expect(levenshteinDistance('sync', 'async')).toBe(1)
      expect(levenshteinDistance('query', 'banana')).toBe(6)
    })

    it('suggests closest command candidates', () => {
      const candidates = ['sync', 'blast', 'doctor', 'status', 'watch', 'serve']

      expect(findClosestCommand('blst', candidates)).toBe('blast')
      expect(findClosestCommand('docter', candidates)).toBe('doctor')
      expect(findClosestCommand('wtch', candidates)).toBe('watch')
      expect(findClosestCommand('stat', candidates)).toBe('status')
      expect(findClosestCommand('xyzabcdef', candidates)).toBeUndefined()
    })
  })

  describe('3D Cross-Plane Terminal Visualizer (visualizer.ts)', () => {
    it('renders 3-plane cross-stack architecture diagram', () => {
      const diagram = renderCrossPlaneDiagram({
        rootSymbol: 'RepositoryWatcher',
        rootFile: 'packages/dictionary/src/sync/watcher.ts',
        z0Ui: ['App.tsx', 'StatusBadge.tsx'],
        z1Api: ['serve.ts', 'sync.ts'],
        z2Data: ['database.sqlite', 'journal.jsonl'],
        depth: 3,
        totalEntities: 6,
      })
      const plain = stripAnsi(diagram)

      expect(plain).toContain('Cross-Plane Semantic Blast Radius for: RepositoryWatcher')
      expect(plain).toContain('Z = 0 : FRONTEND / UI')
      expect(plain).toContain('App.tsx')
      expect(plain).toContain('Z = 1 : DOMAIN & API ROUTES')
      expect(plain).toContain('serve.ts')
      expect(plain).toContain('Z = 2 : DATA & STORAGE PERSISTENCE')
      expect(plain).toContain('database.sqlite')
      expect(plain).toContain('Total Impacted Entities: 6')
    })
  })

  describe('Command Registry & Dispatcher (dispatcher.ts)', () => {
    it('parses command line flags, numbers, booleans and positional arguments', () => {
      const dispatcher = new CliDispatcher()
      const parsed = dispatcher.parseArgs([
        'serve',
        '--port',
        '4000',
        '--daemon',
        '-t',
        'secret',
        'arg1',
        'arg2',
      ])

      expect(parsed.command).toBe('serve')
      expect(parsed.options.port).toBe('4000')
      expect(parsed.options.daemon).toBe(true)
      expect(parsed.options.t).toBe('secret')
      expect(parsed.args).toEqual(['arg1', 'arg2'])
    })

    it('registers commands and invokes handlers with parsed options', async () => {
      const dispatcher = new CliDispatcher()
      let invoked = false
      let receivedOpts: any = null

      dispatcher.register({
        name: 'testcmd',
        category: 'core',
        summary: 'Test command execution',
        usage: 'esc testcmd [--flag]',
        handler: async (_args, opts) => {
          invoked = true
          receivedOpts = opts
        },
      })

      await dispatcher.dispatch(['testcmd', '--flag', 'value'])

      expect(invoked).toBe(true)
      expect(receivedOpts.flag).toBe('value')
    })

    it('renders categorized help menu covering registered categories', () => {
      const dispatcher = createDefaultDispatcher()
      const help = dispatcher.renderHelp()
      const plain = stripAnsi(help)

      expect(plain).toContain('CORE KNOWLEDGE OPERATIONS')
      expect(plain).toContain('REAL-TIME & HYBRID SYNC')
      expect(plain).toContain('ARCHITECTURE & SEMANTIC ANALYSIS')
      expect(plain).toContain('AGENT MEMORY & COLLABORATION')
      expect(plain).toContain('HEALTH, INTEGRITY & SYSTEM')
      expect(plain).toContain('sync')
      expect(plain).toContain('watch')
      expect(plain).toContain('blast')
      expect(plain).toContain('doctor')
    })

    it('renders command-specific help with usage, options, and examples', () => {
      const dispatcher = createDefaultDispatcher()
      const help = dispatcher.renderCommandHelp('blast')
      const plain = stripAnsi(help)

      expect(plain).toContain('BLAST')
      expect(plain).toContain('Compute cross-plane semantic blast radius')
      expect(plain).toContain('USAGE:')
      expect(plain).toContain('esc blast')
      expect(plain).toContain('EXAMPLES:')
    })
  })
})
