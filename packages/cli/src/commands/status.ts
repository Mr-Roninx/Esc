import { loadConfig, requireProject, Config } from '../config'
import { DB, SchemaMigrator, JsonlStore } from '@esc/dictionary'

export async function cmdStatus(options: { json?: boolean } = {}): Promise<void> {
  requireProject(process.cwd())
  const config: Config = loadConfig()
  const db = new DB(config.databasePath)

  try {
    db.verifyIntegrity()

    const files = db.getFiles()
    const routes = db.getRoutes()
    const models = db.getModels()
    const symbols = db.getSymbols()
    const envVars = db.getEnvVars()
    const authSignals = db.getAuthSignals()
    const jobs = db.getJobs()
    const activeClaims = db.getActiveClaims()
    const tests = db.getTests()
    const rules = db.getArchitectureRules()
    const observations = db.getRuntimeObservations()

    let schemaVersion = 1
    let evidenceCount = 0
    let totalEdges = 0
    try {
      const root = process.cwd()
      schemaVersion = SchemaMigrator.getProjectSchemaVersion(root)
      const store = new JsonlStore(root)
      const edges = store.getEdges()
      totalEdges = edges.length
      evidenceCount = edges.filter((e) => e.evidence && e.evidence.length > 0).length
    } catch {
      // fallback
    }

    if (options.json) {
      console.log(
        JSON.stringify(
          {
            schemaVersion,
            database: config.databasePath,
            integrity: 'OK',
            filesIndexed: files.size,
            symbolsExtracted: symbols.length,
            apiRoutes: routes.length,
            dataModels: models.length,
            testsDiscovered: tests.length,
            architectureRules: rules.length,
            runtimeObservations: observations.length,
            graphEdges: totalEdges,
            edgesWithEvidence: evidenceCount,
            environmentVariables: envVars.length,
            authSignals: authSignals.length,
            activeJobs: jobs.length,
            activeAgentClaims: activeClaims.length,
          },
          null,
          2
        )
      )
      db.close()
      return
    }

    console.log('=== Esc System & Knowledge Status ===')
    console.log(`Schema Version: v${schemaVersion}`)
    console.log(`Database: ${config.databasePath} (Integrity: OK)`)
    console.log(`Files Indexed: ${files.size}`)
    console.log(`Symbols Extracted: ${symbols.length}`)
    console.log(`API Routes: ${routes.length}`)
    console.log(`Data Models: ${models.length}`)
    console.log(`Tests Discovered: ${tests.length}`)
    console.log(`Architecture Rules: ${rules.length}`)
    console.log(`Runtime Observations: ${observations.length}`)
    console.log(`Graph Edges: ${totalEdges} (${evidenceCount} with evidence envelopes)`)
    console.log(`Environment Variables: ${envVars.length}`)
    console.log(`Auth Signals: ${authSignals.length}`)
    console.log(`Active Jobs: ${jobs.length}`)
    console.log(`Active Agent Claims: ${activeClaims.length}`)
    console.log('=====================================')

    db.close()
  } catch (err) {
    console.error('Failed to get esc status:', (err as Error).message)
    process.exit(1)
  }
}