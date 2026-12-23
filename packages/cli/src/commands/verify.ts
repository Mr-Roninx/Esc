import { JsonlStore, Verifier, RulesChecker } from '@esc/dictionary'
import { requireProject } from '../config'

export function cmdVerify(): void {
  const projectRoot = process.cwd()

  requireProject(projectRoot)

  const verifier = new Verifier(projectRoot)
  const verifierViolations = verifier.verify()

  const rulesChecker = new RulesChecker(projectRoot)
  const rulesViolations = rulesChecker.check()

  const errors = [
    ...verifierViolations.filter((v) => v.severity === 'error').map((v) => `[${v.type}] ${v.message} (${v.evidence})`),
    ...rulesViolations.filter((v) => v.severity === 'error' || v.severity === 'critical').map((v) => `[${v.rule}] ${v.message} (${v.evidence})`),
  ]

  const warnings = [
    ...verifierViolations.filter((v) => v.severity === 'warn' || v.severity === 'info').map((v) => `[${v.type}] ${v.message} (${v.evidence})`),
    ...rulesViolations.filter((v) => v.severity === 'warn' || v.severity === 'info').map((v) => `[${v.rule}] ${v.message} (${v.evidence})`),
  ]

  const store = new JsonlStore(projectRoot)
  const nodes = store.getNodes()
  const edges = store.getEdges()
  const files = nodes.filter((n) => n.kind === 'file')

  const lines: string[] = []
  lines.push('# Esc Verify')
  lines.push('')
  lines.push(`Nodes: ${nodes.length}`)
  lines.push(`Edges: ${edges.length}`)
  lines.push(`Files: ${files.length}`)
  lines.push('')
  lines.push(`Errors: ${errors.length}`)
  lines.push(`Warnings: ${warnings.length}`)
  lines.push('')

  if (errors.length > 0) {
    lines.push('## Errors')
    for (const e of errors) lines.push(`- ${e}`)
    lines.push('')
  }

  if (warnings.length > 0) {
    lines.push('## Warnings')
    for (const w of warnings) lines.push(`- ${w}`)
    lines.push('')
  }

  if (errors.length === 0 && warnings.length === 0) {
    lines.push('✓ Map is consistent with code and rules')
    console.log(lines.join('\n'))
    process.exit(0)
  } else {
    console.log(lines.join('\n'))
    process.exit(errors.length > 0 ? 1 : 0)
  }
}
