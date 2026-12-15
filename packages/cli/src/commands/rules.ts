import { ArchitectureRuleEngine } from '@esc/dictionary'

export interface RulesOptions {
  json?: boolean
}

export async function cmdRules(_subcommand: string = 'check', options: RulesOptions = {}): Promise<void> {
  const root = process.cwd()
  const engine = new ArchitectureRuleEngine(root)
  const violations = engine.check()

  if (options.json) {
    console.log(JSON.stringify(violations, null, 2))
    const errorCount = violations.filter((v) => v.severity === 'error' || v.severity === 'critical').length
    if (errorCount > 0) {
      process.exit(1)
    }
    return
  }

  console.log('=== Esc Declarative Architecture Rules Evaluation ===')
  if (violations.length === 0) {
    console.log('[PASS] Zero architecture rule violations detected! All layers, cycle bans, and boundaries satisfied.')
    return
  }

  const errors = violations.filter((v) => v.severity === 'error' || v.severity === 'critical')
  const warnings = violations.filter((v) => v.severity === 'warn' || v.severity === 'info')

  console.log(`Evaluated rules with ${violations.length} total violation(s): ${errors.length} error(s), ${warnings.length} warning(s)\n`)

  for (const v of violations) {
    const badge = v.severity === 'critical' ? '[CRITICAL]' : v.severity === 'error' ? '[ERROR]' : '[WARN]'
    console.log(`${badge} [${v.ruleId}] ${v.message}`)
    console.log(`       Evidence: ${v.evidence}`)
    if (v.fixHint) {
      console.log(`       Fix Hint: ${v.fixHint}`)
    }
    if (v.exceptionStatus && v.exceptionStatus !== 'none') {
      console.log(`       Exception: ${v.exceptionStatus.toUpperCase()}`)
    }
    console.log('')
  }

  if (errors.length > 0) {
    console.error(`Architecture check failed with ${errors.length} blocking error(s).`)
    process.exit(1)
  }
}
