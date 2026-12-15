import { JsonlStore, ArchitectureCorrelationService } from '@esc/dictionary'

export interface DriftOptions {
  env?: string
  json?: boolean
}

export async function cmdDrift(options: DriftOptions = {}): Promise<void> {
  const root = process.cwd()
  const store = new JsonlStore(root)
  const service = new ArchitectureCorrelationService(store)
  const env = options.env || 'production'
  const report = service.detectDrift({ environment: env })

  if (options.json) {
    console.log(JSON.stringify(report, null, 2))
    return
  }

  console.log(`=== Esc Architecture Drift Analysis [Environment: ${env}] ===`)
  console.log(`Total Drifts: ${report.totalDrifts}`)
  console.log(`  - Declared not Deployed: ${report.summary.declaredNotDeployed}`)
  console.log(`  - Deployed not Declared: ${report.summary.deployedNotDeclared}`)
  console.log(`  - Observed not Declared: ${report.summary.observedNotDeclared}`)
  console.log(`  - Observed not Deployed: ${report.summary.observedNotDeployed}`)
  console.log(`  - Schema Drift:          ${report.summary.schemaDrift}\n`)

  if (report.totalDrifts === 0) {
    console.log('[PASS] Full alignment between Declared, Deployed, and Observed architecture.')
    return
  }

  for (const drift of report.drifts) {
    const badge = drift.severity === 'high' ? '[CRITICAL]' : drift.severity === 'medium' ? '[WARN]' : '[INFO]'
    console.log(`${badge} [${drift.kind}] Node: ${drift.nodeId}`)
    console.log(`       Message: ${drift.message}`)
    console.log(`       Detected At: ${drift.detectedAt}\n`)
  }
}
