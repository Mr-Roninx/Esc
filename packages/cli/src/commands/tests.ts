import { execFileSync } from 'child_process'
import { TestIntelligenceEngine, JsonlStore, DB } from '@esc/dictionary'
import { loadConfig } from '../config'

export interface TestsCommandOptions {
  impact?: string
  run?: boolean
}

export async function cmdTests(options: TestsCommandOptions = {}): Promise<void> {
  const root = process.cwd()
  const config = loadConfig({}, root)
  const store = new JsonlStore(root)
  let db: DB | undefined
  try {
    db = new DB(config.databasePath)
  } catch {
    // optional db
  }

  try {
    const engine = new TestIntelligenceEngine(root, store, db)

    if (options.impact) {
      console.log(`=== Esc Test-Impact Analysis (TIA) for: ${options.impact} ===`)
      const report = engine.getImpactedTests(options.impact)

      console.log(`Direct Impact Tests:     ${report.directTests.length}`)
      for (const dt of report.directTests) {
        console.log(`  - [DIRECT] ${dt.file} :: ${dt.suiteName ? dt.suiteName + ' > ' : ''}${dt.testName} (${dt.status})`)
      }

      console.log(`\nTransitive Impact Tests: ${report.transitiveTests.length}`)
      for (const tt of report.transitiveTests) {
        console.log(`  - [TRANSITIVE] ${tt.file} :: ${tt.suiteName ? tt.suiteName + ' > ' : ''}${tt.testName} (${tt.status})`)
      }

      if (report.uncoveredFlows.length > 0) {
        console.log(`\n[WARN] Uncovered Logic Flows: ${report.uncoveredFlows.length}`)
        for (const flow of report.uncoveredFlows) {
          console.log(`  - ${flow}`)
        }
      }

      if (report.recommendedCommand) {
        console.log(`\nRecommended Runner Command:`)
        console.log(`  $ ${report.recommendedCommand}`)
      }

      if (options.run) {
        const files = Array.from(
          new Set([
            ...report.directTests.map((t) => t.file),
            ...report.transitiveTests.map((t) => t.file),
          ].filter(Boolean))
        )
        const npxBin = process.platform === 'win32' ? 'npx.cmd' : 'npx'
        if (files.length > 0) {
          console.log(`\nRunning ${files.length} impacted test file(s)...`)
          execFileSync(npxBin, ['vitest', 'run', ...files], { cwd: root, stdio: 'inherit' })
        } else {
          console.log('\nNo impacted test files matched; skipping execution.')
        }
      }
      return
    }

    // General discovery
    console.log('=== Esc Test Intelligence Discovery ===')
    const tests = engine.discoverTests()
    console.log(`Total Tests Discovered: ${tests.length}\n`)

    const byFramework: Record<string, number> = {}
    for (const t of tests) {
      byFramework[t.testFramework] = (byFramework[t.testFramework] ?? 0) + 1
    }

    for (const [fw, count] of Object.entries(byFramework)) {
      console.log(`  - Framework ${fw}: ${count} test(s)`)
    }

    if (options.run) {
      const files = Array.from(new Set(tests.map((t) => t.file).filter(Boolean)))
      if (files.length > 0) {
        const npxBin = process.platform === 'win32' ? 'npx.cmd' : 'npx'
        console.log(`\nRunning ${files.length} discovered test file(s)...`)
        execFileSync(npxBin, ['vitest', 'run', ...files], { cwd: root, stdio: 'inherit' })
      } else {
        console.log('\nNo test files discovered to run.')
      }
      return
    }

    console.log(`\nUse "esc tests --impact <target-file>" to calculate test-impact analysis on changes.`)
  } finally {
    db?.close()
  }
}
