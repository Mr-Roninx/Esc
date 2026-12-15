import * as fs from 'fs'
import * as path from 'path'
import { JsonlStore, CrossStackImpactAnalyzer, ImpactClass } from '@esc/dictionary'

export interface ImpactOptions {
  class?: ImpactClass
  json?: boolean
  maxDepth?: number
}

export function cmdImpact(target: string, options: ImpactOptions = {}): void {
  const projectRoot = process.cwd()

  if (!fs.existsSync(path.join(projectRoot, '.esc', 'config.json'))) {
    console.error('Esc is not initialized in this project. Run `esc init` first.')
    process.exit(1)
  }

  const store = new JsonlStore(projectRoot)
  let normalizedTarget = target
  let node = store.getNode(normalizedTarget)

  if (!node && !target.includes(':')) {
    // Try file: or symbol: prefixes
    if (store.getNode(`file:${target}`)) {
      normalizedTarget = `file:${target}`
      node = store.getNode(normalizedTarget)
    } else if (store.getNode(`symbol:${target}`)) {
      normalizedTarget = `symbol:${target}`
      node = store.getNode(normalizedTarget)
    } else if (store.getNode(`table:${target}`)) {
      normalizedTarget = `table:${target}`
      node = store.getNode(normalizedTarget)
    } else if (store.getNode(`endpoint:${target}`)) {
      normalizedTarget = `endpoint:${target}`
      node = store.getNode(normalizedTarget)
    }
  }

  if (!node) {
    console.error(`No node found for: ${target}`)
    process.exit(1)
  }

  const analyzer = new CrossStackImpactAnalyzer(store)
  const report = analyzer.analyze(normalizedTarget, {
    maxDepth: options.maxDepth,
    filterClass: options.class,
  })

  if (options.json) {
    console.log(JSON.stringify(report, null, 2))
    return
  }

  const lines: string[] = []
  lines.push(`=== Cross-Stack 6-Class Impact Analysis: ${normalizedTarget} ===`)
  lines.push(`Total Impacted Entities: ${report.totalImpacted}`)
  lines.push(
    `Summary: Direct Code: ${report.summary.direct_code} | Contracts: ${report.summary.contract} | Data: ${report.summary.data} | Infrastructure: ${report.summary.infrastructure} | Operational: ${report.summary.operational} | Verification: ${report.summary.verification}`
  )
  lines.push('')

  const classes: { key: ImpactClass; title: string }[] = [
    { key: 'direct_code', title: '1. Direct Code & Callers' },
    { key: 'contract', title: '2. API Contracts & Schemas' },
    { key: 'data', title: '3. Data Persistence & Migrations' },
    { key: 'infrastructure', title: '4. Infrastructure & Workloads' },
    { key: 'operational', title: '5. Operational & SLOs' },
    { key: 'verification', title: '6. Verification & Tests' },
  ]

  for (const c of classes) {
    const items = report.itemsByClass[c.key]
    lines.push(`## ${c.title} (${items.length}):`)
    if (items.length === 0) {
      lines.push('  (none)')
    } else {
      for (const it of items) {
        const badge = it.riskLevel === 'critical' ? '[CRITICAL]' : it.riskLevel === 'high' ? '[HIGH]' : '[MED]'
        lines.push(`  - ${badge} ${it.id} [${it.kind}] via ${it.edgeKind} (${it.reason})`)
      }
    }
    lines.push('')
  }

  if (report.recommendedTests.length > 0) {
    lines.push(`## Recommended Tests to Run:`)
    for (const t of report.recommendedTests) {
      lines.push(`  - ${t}`)
    }
    lines.push('')
  }

  if (report.risks.length > 0) {
    lines.push(`## Cross-Stack Risks:`)
    for (const r of report.risks) {
      lines.push(`  - ${r}`)
    }
  }

  console.log(lines.join('\n'))
}
