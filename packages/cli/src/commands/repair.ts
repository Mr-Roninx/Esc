import { GraphRepairService } from '@esc/dictionary'

export interface RepairOptions {
  dryRun?: boolean
  auto?: boolean
}

export async function cmdRepair(options: RepairOptions = {}): Promise<void> {
  const root = process.cwd()
  const service = new GraphRepairService(root)

  console.log('=== Esc Self-Healing Graph Repair Service ===')
  if (options.dryRun) {
    console.log('[Mode: Dry-Run (Diagnostic Preview)]\n')
  } else {
    console.log('[Mode: Active Auto-Repair]\n')
  }

  const report = service.repair({
    dryRun: options.dryRun,
    auto: options.auto,
  })

  console.log(`Status: ${report.state.toUpperCase()}`)
  console.log(`Total Issues Detected: ${report.totalIssues}`)
  console.log(`Pruned Dangling Edges: ${report.prunedEdges}`)
  console.log(`Refreshed Stale Cards: ${report.refreshedCards}`)

  if (report.flaggedForReview.length > 0) {
    console.log(`Flagged for Human Review (${report.flaggedForReview.length}):`)
    for (const item of report.flaggedForReview) {
      console.log(`  - ${item}`)
    }
  }

  if (report.details.length > 0) {
    console.log('\nRepair Actions Log:')
    for (const d of report.details) {
      console.log(`  * ${d}`)
    }
  }
}
