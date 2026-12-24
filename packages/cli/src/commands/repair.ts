import { GraphRepairService, type RepairReport } from '@esc/dictionary'
import { requireProject } from '../config'
import { updateMap } from './revision-helper'

export interface RepairOptions {
  dryRun?: boolean
  auto?: boolean
}

/** Reads files that changed or were deleted since the last update, then removes broken links. */
export async function repairMap(projectRoot: string, options: RepairOptions = {}): Promise<RepairReport> {
  const found = new GraphRepairService(projectRoot).repair({ ...options, dryRun: true })
  if (options.dryRun) return found
  if (!found.needsUpdate) return new GraphRepairService(projectRoot).repair(options)

  // The update comes first: it finds deleted files by their cards, which the repair removes
  await updateMap(projectRoot)
  const { state, flaggedForReview, needsUpdate } = new GraphRepairService(projectRoot).repair(options)
  return { ...found, state, flaggedForReview, needsUpdate }
}

export async function cmdRepair(options: RepairOptions = {}): Promise<void> {
  const root = process.cwd()
  requireProject(root)

  console.log('=== Esc Self-Healing Graph Repair Service ===')
  if (options.dryRun) {
    console.log('[Mode: Dry-Run (Diagnostic Preview)]\n')
  } else {
    console.log('[Mode: Active Auto-Repair]\n')
  }

  const report = await repairMap(root, {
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
