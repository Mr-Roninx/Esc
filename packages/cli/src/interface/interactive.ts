/**
 * Interactive REPL Shell & Terminal Dashboard for Esc
 */

import * as readline from 'readline'
import * as path from 'path'
import * as fs from 'fs'
import { c, banner, box, badge, ANSI, isColorSupported } from './terminal'
import { CliDispatcher } from './dispatcher'

const SUBCOMMAND_COMPLETIONS: Record<string, string[]> = {
  watch: ['enable', 'disable', 'status', 'reconcile'],
  serve: ['stop', '--port', '--daemon', '--tunnel', '--allow-write'],
  hooks: ['status', 'install', 'uninstall'],
  rules: ['check'],
  task: ['start', 'note', 'done'],
  job: ['create', 'list', 'claim', 'complete', 'status'],
  locks: ['list', 'release'],
  key: ['generate', 'list', 'revoke'],
  api: ['set', 'generate', 'get', 'verify', 'list', 'revoke'],
  billing: ['plans', 'status', 'subscribe', 'portal', 'topup', 'usage', 'simulate'],
  incident: ['list', 'declare', 'mitigate', 'resolve'],
}

export function splitShellArgs(input: string): string[] {
  const args: string[] = []
  let current = ''
  let quote: '"' | "'" | null = null
  let escaped = false
  let hasToken = false

  for (let i = 0; i < input.length; i++) {
    const ch = input[i]
    if (escaped) {
      current += ch
      escaped = false
      hasToken = true
      continue
    }
    if (ch === '\\' && quote !== "'") {
      escaped = true
      hasToken = true
      continue
    }
    if (quote) {
      if (ch === quote) {
        quote = null
      } else {
        current += ch
        hasToken = true
      }
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      hasToken = true
      continue
    }
    if (/\s/.test(ch)) {
      if (hasToken) {
        args.push(current)
        current = ''
        hasToken = false
      }
      continue
    }
    current += ch
    hasToken = true
  }

  if (escaped) current += '\\'
  if (hasToken) args.push(current)
  return args
}

export async function startInteractiveShell(
  dispatcher: CliDispatcher,
  projectRoot: string = process.cwd()
): Promise<void> {
  const configFile = path.resolve(projectRoot, '.esc', 'config.json')
  let projectId = 'esc-workspace'
  if (fs.existsSync(configFile)) {
    try {
      const cfg = JSON.parse(fs.readFileSync(configFile, 'utf-8'))
      if (cfg.projectId) projectId = cfg.projectId
    } catch {
      // fallback
    }
  }

  if (process.stdout.isTTY) {
    console.clear()
  }
  console.log(banner('1.3.0', projectId))
  console.log('')

  const welcomeBox = box(
    [
      `${c.bold(c.white('Interactive Esc Terminal Shell'))} — ${c.dim('Live Knowledge & Living Memory')}`,
      ``,
      `  • Type ${c.cyan('help')} or ${c.cyan('?')} to view available commands.`,
      `  • Type ${c.cyan('overview')} for real-time project metrics & watcher status.`,
      `  • Press ${c.cyan('Tab')} for command auto-completion.`,
      `  • Type ${c.cyan('exit')} or press ${c.cyan('Ctrl+C')} to exit.`,
    ].join('\n'),
    {
      title: 'ESC INTERACTIVE MODE',
      borderColor: isColorSupported() ? ANSI.cyan : '',
      rounded: true,
    }
  )
  console.log(welcomeBox)
  console.log('')

  const commands = dispatcher.getAllCommands().map((cmd) => cmd.name)
  const builtins = ['help', 'overview', 'clear', 'cls', 'exit', 'quit', '?']
  const allCompletions = [...commands, ...builtins]

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    prompt: `${c.bold(c.brightCyan('esc'))} ${c.dim(`(${projectId})`)} ${c.yellow('❯')} `,
    completer: (line: string) => {
      const trimmedStart = line.trimStart()
      const parts = trimmedStart.split(/\s+/)
      if (parts.length > 1) {
        const subOpts = SUBCOMMAND_COMPLETIONS[parts[0]] || []
        const prefix = parts[parts.length - 1]
        const hits = subOpts.filter((opt) => opt.startsWith(prefix))
        return [hits.length ? hits : subOpts, prefix]
      }
      const hits = allCompletions.filter((cmd) => cmd.startsWith(trimmedStart))
      return [hits.length ? hits : allCompletions, line]
    },
  })

  return new Promise<void>((resolve) => {
    let finished = false
    const finish = () => {
      if (finished) return
      finished = true
      resolve()
    }

    // Commands piped in arrive all at once, and the input can end before they have run
    let closed = false
    let leaving = false
    let queue = Promise.resolve()
    const prompt = () => {
      if (!closed) rl.prompt()
    }
    prompt()

    const run = async (line: string) => {
      if (leaving) return
      const trimmed = line.trim()
      if (!trimmed) {
        prompt()
        return
      }

      if (trimmed === 'exit' || trimmed === 'quit') {
        console.log(`\n${c.dim('Exiting Esc interactive shell. Goodbye!')}\n`)
        leaving = true
        rl.close()
        return
      }

      if (trimmed === 'clear' || trimmed === 'cls') {
        if (process.stdout.isTTY) {
          console.clear()
        }
        console.log(banner('1.3.0', projectId))
        prompt()
        return
      }

      if (trimmed === 'help' || trimmed === '?') {
        console.log(dispatcher.renderHelp())
        prompt()
        return
      }

      if (trimmed === 'overview') {
        console.log(`\n${badge('info')} Loading live project facts...\n`)
        try {
          await dispatcher.dispatch(['status'], { projectRoot, throwOnExit: true })
        } catch (err) {
          console.error(`${badge('fail')} Overview error: ${(err as Error).message}`)
        }
        console.log('')
        prompt()
        return
      }

      const rawArgs = splitShellArgs(trimmed)
      try {
        await dispatcher.dispatch(rawArgs, { projectRoot, throwOnExit: true })
      } catch (err) {
        console.error(`${badge('fail')} Error: ${(err as Error).message}`)
      }

      console.log('')
      prompt()
    }

    rl.on('line', (line) => {
      queue = queue.then(() => run(line))
    })

    rl.on('close', () => {
      closed = true
      void queue.then(finish)
    })
  })
}
