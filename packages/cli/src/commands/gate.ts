import {
  evaluateCliGates,
  readCliGateAudit,
  COMMAND_POLICIES,
} from '../interface/gates'
import { badge, c, table } from '../interface/terminal'

export interface GateCommandOptions {
  json?: boolean
  limit?: number
  'api-key'?: string
  apiKey?: string
  [key: string]: any
}

export async function cmdGate(
  args: string[],
  options: GateCommandOptions = {},
  projectRoot: string = process.cwd()
): Promise<void> {
  const effectiveRoot =
    typeof options['project-root'] === 'string' && options['project-root']
      ? options['project-root']
      : projectRoot
  const sub = (args[0] || 'check').toLowerCase()

  if (sub === 'check') {
    const targetCmd = args[1] || 'status'
    const targetArgs = args.slice(2)
    const decision = evaluateCliGates({
      commandName: targetCmd,
      args: targetArgs,
      options,
      projectRoot: effectiveRoot,
    })

    if (options.json) {
      console.log(
        JSON.stringify(
          {
            command: targetCmd,
            args: targetArgs,
            allowed: decision.allowed,
            blockedBy: decision.blockedBy || null,
            reason: decision.reason || null,
            remediation: decision.remediation || null,
            requireApiKey: decision.requireApiKey,
            requiredRole: decision.requiredRole,
            requiredTier: decision.requiredTier,
            creditsRequired: decision.creditsRequired,
            activeRole: decision.role || null,
            activeTier: decision.tier || null,
            creditsRemaining: decision.creditsRemaining ?? null,
            planSource: decision.planSource ?? null,
          },
          null,
          2
        )
      )
      return
    }

    const statusBadge = decision.allowed ? badge('pass') : badge('fail')
    console.log(`\n${statusBadge} ${c.bold(`Gate Policy Inspection: esc ${targetCmd}`)}`)
    console.log(`  Auth Mode:      ${decision.requireApiKey ? c.cyan('Strict API Key Required') : decision.planSource === 'account' ? c.cyan('Esc account') : decision.planSource === 'free' ? c.dim('No account (Free)') : c.dim('Local Open Mode')}`)
    console.log(`  Required Role:  ${c.cyan(decision.requiredRole)} (active: ${decision.role ? c.white(decision.role) : c.dim('n/a')})`)
    console.log(`  Required Tier:  ${c.cyan(decision.requiredTier)} (active: ${decision.tier ? c.white(decision.tier) : c.dim('n/a')})`)
    console.log(`  Credit Cost:    ${c.cyan(`${decision.creditsRequired} op(s)`)} (remaining: ${decision.creditsRemaining !== undefined ? c.white(decision.creditsRemaining.toLocaleString()) : c.dim('unmetered')})`)
    console.log(`  Outcome:        ${decision.allowed ? c.green('ALLOWED') : c.red(`BLOCKED (${decision.blockedBy?.toUpperCase()})`)}`)
    if (!decision.allowed && decision.reason) {
      console.log(`  Reason:         ${decision.reason}`)
    }
    if (!decision.allowed && decision.remediation) {
      console.log(`  Next Step:      ${c.cyan(decision.remediation)}`)
    }
    console.log('')
    return
  }

  if (sub === 'policies' || sub === 'matrix') {
    const entries = Object.entries(COMMAND_POLICIES)
    if (options.json) {
      console.log(JSON.stringify(COMMAND_POLICIES, null, 2))
      return
    }
    console.log(`\n${c.bold('=== Esc CLI Gate & Entitlement Matrix ===')}\n`)
    const rows = entries.map(([name, p]) => [
      c.cyan(name),
      p.minRole,
      p.minTier,
      String(p.creditCost),
      p.quotaExempt ? 'exempt' : 'metered',
    ])
    console.log(table(['Command', 'Min Role', 'Min Tier', 'Cost', 'Quota'], rows))
    console.log('')
    return
  }

  if (sub === 'audit') {
    const limit = typeof options.limit === 'number' && options.limit > 0 ? options.limit : 25
    const entries = readCliGateAudit(limit, effectiveRoot)
    if (options.json) {
      console.log(JSON.stringify(entries, null, 2))
      return
    }
    console.log(`\n${c.bold('=== Esc CLI Gate Decision Audit ===')}\n`)
    if (entries.length === 0) {
      console.log(`${badge('info')} No CLI gate events recorded yet.\n`)
      return
    }
    const rows = entries.map((e) => [
      new Date(e.ts).toLocaleTimeString(),
      c.cyan(e.command),
      e.allowed ? c.green('ALLOW') : c.red(`DENY (${e.blockedBy || 'gate'})`),
      e.role || '-',
      e.tier || '-',
      String(e.creditsRequired),
    ])
    console.log(table(['Time', 'Command', 'Decision', 'Role', 'Tier', 'Cost'], rows))
    console.log('')
    return
  }

  console.log(`\nUsage: esc gate <check|policies|audit> [args]`)
  console.log(`  check <cmd> [--json]   Dry-run all CLI gates for a command`)
  console.log(`  policies [--json]      List role, tier, and credit costs per command`)
  console.log(`  audit [--limit N]      Inspect recent CLI gate decisions\n`)
}
