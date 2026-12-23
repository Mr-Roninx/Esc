/**
 * Esc Command Registry & Dispatcher
 */

import { c, banner, table, badge } from './terminal'
import { findClosestCommand } from './fuzzy'
import { consumeQuota } from '../billing/quota'
import {
  planFor,
  planNeedsCheck,
  recordUsage,
  sendUsage,
  syncAccount,
} from '../account/client'
import { accountKeyFor, evaluateCliGates, recordCliGateAudit, supportsDryRun, usageName } from './gates'

export type CommandCategory = 'core' | 'realtime' | 'analysis' | 'agent' | 'system'

export interface CommandOption {
  name: string
  short?: string
  description: string
  type?: 'boolean' | 'string' | 'number'
}

export interface CommandDefinition {
  name: string
  aliases?: string[]
  category: CommandCategory
  summary: string
  usage: string
  options?: CommandOption[]
  examples?: string[]
  handler: (args: string[], options: Record<string, any>) => Promise<void>
}

export interface ParsedArgs {
  command?: string
  args: string[]
  options: Record<string, any>
}

export class CliExitError extends Error {
  public readonly exitCode: number

  constructor(exitCode: number, message: string) {
    super(message)
    this.name = 'CliExitError'
    this.exitCode = exitCode
  }
}

const GLOBAL_BOOLEAN_FLAGS = new Set([
  'help',
  'h',
  'version',
  'v',
  'no-llm',
  'json',
  'yes',
  'y',
  'dry-run',
  'auto',
  'force',
  'full',
  'daemon',
  'd',
  'tunnel',
  'allow-write',
  'stop',
  'run',
  'quick',
])

export class CliDispatcher {
  private commands = new Map<string, CommandDefinition>()
  private aliasMap = new Map<string, string>()

  public register(cmd: CommandDefinition): this {
    this.commands.set(cmd.name, cmd)
    if (cmd.aliases) {
      for (const alias of cmd.aliases) {
        this.aliasMap.set(alias, cmd.name)
      }
    }
    return this
  }

  public getCommand(name: string): CommandDefinition | undefined {
    const resolvedName = this.aliasMap.get(name) || name
    return this.commands.get(resolvedName)
  }

  public getAllCommands(): CommandDefinition[] {
    return Array.from(this.commands.values())
  }

  private getBooleanOptionNames(cmdDef?: CommandDefinition): Set<string> {
    const bools = new Set(GLOBAL_BOOLEAN_FLAGS)
    if (cmdDef?.options) {
      for (const opt of cmdDef.options) {
        const cleanShort = opt.short ? opt.short.replace(/^-+/, '') : undefined
        if (opt.type === 'boolean') {
          bools.add(opt.name)
          if (cleanShort) bools.add(cleanShort)
        } else if (opt.type === 'string' || opt.type === 'number') {
          bools.delete(opt.name)
          if (cleanShort) bools.delete(cleanShort)
        }
      }
    }
    return bools
  }

  private getValueOptionNames(cmdDef?: CommandDefinition): Set<string> {
    const vals = new Set<string>(['api-key', 'apiKey', 'project-root'])
    if (cmdDef?.options) {
      for (const opt of cmdDef.options) {
        if (opt.type === 'string' || opt.type === 'number') {
          vals.add(opt.name)
          if (opt.short) vals.add(opt.short.replace(/^-+/, ''))
        }
      }
    }
    return vals
  }

  public parseArgs(argv: string[]): ParsedArgs {
    const options: Record<string, any> = {}
    const positional: string[] = []
    let command: string | undefined

    // Locate command token first (supporting both `esc cmd ...` and `esc --flag val cmd ...`)
    let cmdTokenIndex = -1
    if (argv.length > 0 && !argv[0].startsWith('-')) {
      command = argv[0]
      cmdTokenIndex = 0
    } else {
      for (let k = 0; k < argv.length; k++) {
        const tok = argv[k]
        if (tok === '--') break
        if (!tok.startsWith('-')) {
          const prev = k > 0 ? argv[k - 1] : undefined
          const prevKey =
            prev && prev.startsWith('--') && !prev.includes('=')
              ? prev.slice(2)
              : prev && prev.startsWith('-') && prev.length === 2
                ? prev.slice(1)
                : undefined
          if (!prevKey || GLOBAL_BOOLEAN_FLAGS.has(prevKey)) {
            command = tok
            cmdTokenIndex = k
            break
          }
        }
      }
    }

    const cmdDef = command ? this.getCommand(command) : undefined
    const booleanFlags = this.getBooleanOptionNames(cmdDef)
    const valueFlags = this.getValueOptionNames(cmdDef)

    for (let i = 0; i < argv.length; i++) {
      if (i === cmdTokenIndex) continue
      const arg = argv[i]
      if (arg === '--') {
        positional.push(...argv.slice(i + 1))
        break
      }
      if (arg.startsWith('--')) {
        const eqIdx = arg.indexOf('=')
        if (eqIdx !== -1) {
          const key = arg.slice(2, eqIdx)
          const val = arg.slice(eqIdx + 1)
          options[key] = val
        } else {
          const key = arg.slice(2)
          const next = argv[i + 1]
          const isExplicitBool = booleanFlags.has(key) && !valueFlags.has(key)
          if (!isExplicitBool && next !== undefined && !next.startsWith('-')) {
            options[key] = next
            i++
          } else {
            options[key] = true
          }
        }
      } else if (arg.startsWith('-') && arg.length === 2) {
        const key = arg.slice(1)
        const next = argv[i + 1]
        const isExplicitBool = booleanFlags.has(key) && !valueFlags.has(key)
        if (!isExplicitBool && next !== undefined && !next.startsWith('-')) {
          options[key] = next
          i++
        } else {
          options[key] = true
        }
      } else {
        positional.push(arg)
      }
    }

    return { command, args: positional, options }
  }

  public async dispatch(
    rawArgv: string[],
    dispatchOptions: {
      projectRoot?: string
      skipAuth?: boolean
      throwOnExit?: boolean
    } = {}
  ): Promise<void> {
    const parsed = this.parseArgs(rawArgv)

    const failExit = (message: string): never => {
      if (dispatchOptions.throwOnExit) {
        throw new CliExitError(1, message)
      }
      process.exit(1)
    }

    if (parsed.command === 'help' && !this.getCommand('help')) {
      parsed.command = parsed.args[0]
      parsed.options.help = true
    }

    if ((parsed.options.version || parsed.options.v) && !parsed.command) {
      console.log('Esc v1.3.0')
      return
    }

    if (parsed.options.help || parsed.options.h || !parsed.command) {
      if (parsed.command) {
        console.log(this.renderCommandHelp(parsed.command))
      } else {
        console.log(this.renderHelp())
      }
      return
    }

    if (parsed.options.version || parsed.options.v) {
      console.log('Esc v1.3.0')
      return
    }

    const cmdDef = this.getCommand(parsed.command)

    if (!cmdDef) {
      const allNames = [
        ...Array.from(this.commands.keys()),
        ...Array.from(this.aliasMap.keys()),
      ]
      const suggestion = findClosestCommand(parsed.command, allNames)

      console.error(
        `${badge('fail')} Unknown command: ${c.bold(c.red(parsed.command))}`
      )
      if (suggestion) {
        console.error(`\n  Did you mean: ${c.bold(c.cyan(`esc ${suggestion}`))}?`)
      }
      console.error(`\nRun ${c.cyan('esc --help')} for available commands.\n`)
      return failExit(`Unknown command: ${parsed.command}`)
    }

    // Never run a real operation for someone who asked for a preview
    if (parsed.options['dry-run'] && !supportsDryRun(cmdDef.name)) {
      const message = `'esc ${cmdDef.name}' does not support --dry-run. Nothing was run.`
      console.error(`${badge('fail')} ${message}`)
      return failExit(message)
    }

    // 5-Layer Security, Role RBAC, Tier Entitlement & Weighted Quota Gatekeeper
    const projectRoot = dispatchOptions.projectRoot || process.cwd()
    const evaluate = () =>
      evaluateCliGates({
        commandName: cmdDef.name,
        args: parsed.args,
        options: parsed.options,
        projectRoot,
        skipAuth: dispatchOptions.skipAuth,
      })
    let decision = evaluate()
    const accountKey = decision.planSource ? accountKeyFor(parsed.options, projectRoot) : null
    if (accountKey) {
      // Someone who has just paid should not have to wait for the daily check
      const timeoutMs = !decision.allowed ? 10_000 : planNeedsCheck(accountKey) ? 5_000 : 0
      if (timeoutMs) {
        await syncAccount(accountKey, timeoutMs)
        decision = evaluate()
      }
    }
    if (decision.notice && decision.allowed && !parsed.options.json) {
      console.error(`${badge('info')} ${decision.notice}`)
    }

    if (decision.requireApiKey && !decision.policy.skipAuth) {
      recordCliGateAudit(projectRoot, {
        ts: new Date().toISOString(),
        command: cmdDef.name,
        subcommand: parsed.args[0],
        allowed: decision.allowed,
        blockedBy: decision.blockedBy,
        keyId: decision.keyId,
        role: decision.role,
        tier: decision.tier,
        creditsRequired: decision.creditsRequired,
        creditsRemaining: decision.creditsRemaining,
        reason: decision.reason,
      })
    }

    if (!decision.allowed) {
      if (parsed.options.json) {
        console.error(
          JSON.stringify({
            ok: false,
            gate: decision.blockedBy,
            command: cmdDef.name,
            reason: decision.reason,
            requiredRole: decision.requiredRole,
            requiredTier: decision.requiredTier,
            creditsRequired: decision.creditsRequired,
            creditsRemaining: decision.creditsRemaining ?? 0,
            remediation: decision.remediation,
          })
        )
        return failExit(`${decision.blockedBy || 'gate'}: ${decision.reason}`)
      }

      if (decision.blockedBy === 'auth') {
        console.error(
          `\n${badge('fail')} ${c.bold(c.red('Authentication Required: Only a valid API key is able to use Esc.'))}`
        )
        console.error(`\n  ${c.dim('Error:')} ${decision.reason}`)
        console.error(`  ${c.dim('To configure a valid key, run:')} ${c.cyan('esc api set <your-api-key>')}`)
        console.error(`  ${c.dim('Or generate an active key with:')} ${c.cyan('esc api generate')}`)
        console.error(`  ${c.dim('Or provide via CLI flag or environment variable:')}`)
        console.error(`    ${c.white('esc ' + rawArgv.join(' ') + ' --api-key <key>')}`)
        const envHint =
          process.platform === 'win32'
            ? 'set ESC_API_KEY=<key>  (PowerShell: $env:ESC_API_KEY="<key>")'
            : 'export ESC_API_KEY=<key>'
        console.error(`    ${c.white(envHint)}\n`)
        return failExit(`Authentication required for command '${cmdDef.name}'`)
      }

      const gateTitle =
        decision.blockedBy === 'rbac'
          ? 'Role Permission Gate: Execution Blocked'
          : decision.blockedBy === 'tier'
            ? 'Plan Entitlement Gate: Upgrade Required'
            : 'Subscription / Quota Guard: Execution Blocked'

      console.error(`\n${badge('fail')} ${c.bold(c.red(gateTitle))}`)
      console.error(`\n  ${c.dim('Reason:')} ${decision.reason}`)
      if (decision.remediation) {
        console.error(`  ${c.dim('Next step:')} ${c.cyan(decision.remediation)}`)
      }
      console.error(`  ${c.dim('Inspect gate policy:')} ${c.cyan(`esc gate check ${cmdDef.name}`)}\n`)
      return failExit(`${gateTitle}: ${decision.reason}`)
    }

    const usesPlan = decision.planSource && decision.creditsRequired > 0
    if (usesPlan) {
      const name = usageName(cmdDef.name, parsed.options)
      if (!recordUsage(accountKey, planFor(accountKey), name, decision.creditsRequired)) {
        console.error(`${badge('info')} This command wasn't counted: the Esc settings folder can't be written.`)
      }
    } else if (decision.keyId && decision.creditsRequired > 0) {
      consumeQuota(decision.keyId, decision.creditsRequired, projectRoot, `cli:${cmdDef.name}`)
    }

    try {
      const handlerOptions =
        dispatchOptions.projectRoot && !parsed.options['project-root']
          ? { ...parsed.options, 'project-root': dispatchOptions.projectRoot }
          : parsed.options
      await cmdDef.handler(parsed.args, handlerOptions)
      if (usesPlan && accountKey) await sendUsage(accountKey, 3_000)
    } catch (err) {
      if (err instanceof CliExitError) {
        if (dispatchOptions.throwOnExit) throw err
        process.exit(err.exitCode)
      }
      console.error(`${badge('fail')} Error: ${(err as Error).message}`)
      return failExit((err as Error).message)
    }
  }

  public renderHelp(categoryFilter?: CommandCategory): string {
    const lines: string[] = []
    lines.push(banner('1.3.0'))
    lines.push('')
    lines.push(
      `${c.bold('USAGE:')} ${c.cyan('esc')} ${c.yellow('[command]')} ${c.dim('[options] [arguments]')}`
    )
    lines.push('')

    const categoryTitles: Record<CommandCategory, string> = {
      core: '⚡ CORE KNOWLEDGE OPERATIONS',
      realtime: '⏱️  REAL-TIME & HYBRID SYNC',
      analysis: '🔍 ARCHITECTURE & SEMANTIC ANALYSIS',
      agent: '🤖 AGENT MEMORY & COLLABORATION',
      system: '🛡️  HEALTH, INTEGRITY & SYSTEM',
    }

    const categories: CommandCategory[] = [
      'core',
      'realtime',
      'analysis',
      'agent',
      'system',
    ]

    for (const cat of categories) {
      if (categoryFilter && categoryFilter !== cat) continue

      const catCommands = Array.from(this.commands.values()).filter(
        (c) => c.category === cat
      )
      if (catCommands.length === 0) continue

      lines.push(c.bold(c.cyan(categoryTitles[cat])))

      const rows: string[][] = catCommands.map((cmd) => {
        const namePart = `${c.bold(c.white(cmd.name))}${cmd.aliases ? c.dim(` (${cmd.aliases.join(', ')})`) : ''}`
        return [namePart, c.gray(cmd.summary)]
      })

      lines.push(table(['Command', 'Description'], rows, { colWidths: [24, 60] }))
      lines.push('')
    }

    lines.push(`${c.bold('GLOBAL FLAGS:')}`)
    lines.push(`  ${c.cyan('--help, -h')}       Show help for command or all commands`)
    lines.push(`  ${c.cyan('--json')}           Output results formatted as JSON`)
    lines.push(`  ${c.cyan('--no-llm')}         Run offline without LLM API calls`)
    lines.push(`  ${c.cyan('--yes, -y')}        Skip interactive confirmation prompts`)
    lines.push('')
    lines.push(
      `${c.dim('Run')} ${c.cyan('esc <command> --help')} ${c.dim('for detailed options on any command.')}`
    )
    lines.push(
      `${c.dim('Run')} ${c.cyan('esc interactive')} ${c.dim('to launch the interactive terminal shell.')}`
    )
    lines.push('')

    return lines.join('\n')
  }

  public renderCommandHelp(commandName: string): string {
    const cmd = this.getCommand(commandName)
    if (!cmd) {
      return `Unknown command: ${commandName}`
    }

    const lines: string[] = []
    lines.push(`${c.bold(c.brightCyan(cmd.name.toUpperCase()))} - ${cmd.summary}`)
    lines.push('')
    lines.push(`${c.bold('USAGE:')} ${c.cyan(cmd.usage)}`)
    lines.push('')

    if (cmd.aliases && cmd.aliases.length > 0) {
      lines.push(`${c.bold('ALIASES:')} ${cmd.aliases.join(', ')}`)
      lines.push('')
    }

    if (cmd.options && cmd.options.length > 0) {
      lines.push(`${c.bold('OPTIONS:')}`)
      for (const opt of cmd.options) {
        const flag = opt.short ? `${opt.short}, --${opt.name}` : `--${opt.name}`
        lines.push(`  ${c.cyan(flag.padEnd(20))} ${c.gray(opt.description)}`)
      }
      lines.push('')
    }

    if (cmd.examples && cmd.examples.length > 0) {
      lines.push(`${c.bold('EXAMPLES:')}`)
      for (const ex of cmd.examples) {
        lines.push(`  ${c.dim('$')} ${c.white(ex)}`)
      }
      lines.push('')
    }

    return lines.join('\n')
  }
}
