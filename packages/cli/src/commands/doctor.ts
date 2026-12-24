import * as fs from 'fs'
import * as path from 'path'
import { loadConfig, requireProject, Config } from '../config'
import { DB, SchemaMigrator, JsonlStore } from '@esc/dictionary'

export async function cmdDoctor(): Promise<void> {
  requireProject(process.cwd())
  const config: Config = loadConfig()
  console.log('Running Esc Doctor Health Checks...')
  let failures = 0

  // 1. Check database (without creating a blank DB in an uninitialized directory)
  try {
    const resolvedDbPath = path.resolve(process.cwd(), config.databasePath)
    if (!fs.existsSync(resolvedDbPath)) {
      console.error(`[FAIL] Database file not found at ${config.databasePath}. Run "esc init" and "esc sync" first.`)
      failures++
    } else {
      const db = new DB(resolvedDbPath)
      try {
        db.verifyIntegrity()
        console.log('[PASS] SQLite Database Integrity Check passed (WAL mode enabled).')
      } finally {
        db.close()
      }
    }
  } catch (err) {
    console.error('[FAIL] Database Integrity Check failed:', (err as Error).message)
    failures++
  }

  // 2. Check schema migration status
  try {
    const root = process.cwd()
    const migrationStatus = SchemaMigrator.canMigrate(root)
    if (migrationStatus.canMigrate) {
      console.warn(`[WARN] Schema is at v${migrationStatus.currentVersion}. Run "esc migrate" to upgrade to v${migrationStatus.targetVersion}.`)
    } else {
      console.log(`[PASS] Schema version verified: v${migrationStatus.currentVersion}.`)
    }
  } catch (err) {
    console.error('[FAIL] Schema version check failed:', (err as Error).message)
    failures++
  }

  // 3. Check evidence envelope status
  try {
    const store = new JsonlStore(process.cwd())
    const edges = store.getEdges()
    const edgesWithEvidence = edges.filter((e) => e.evidence && e.evidence.length > 0)
    console.log(`[PASS] Graph Evidence Integrity: ${edgesWithEvidence.length}/${edges.length} edges carry structured evidence envelopes.`)
  } catch (err) {
    console.warn('[WARN] Graph Evidence check warning:', (err as Error).message)
  }

  // 4. Check configuration
  try {
    const escDir = path.resolve(process.cwd(), '.esc')
    if (fs.existsSync(escDir)) {
      console.log('[PASS] .esc configuration directory verified.')
    } else {
      console.warn('[WARN] .esc directory not found. Run esc init.')
    }
  } catch (err) {
    console.error('[FAIL] Configuration error:', (err as Error).message)
    failures++
  }

  // 5. Check ledger
  try {
    const ledgerDir = path.resolve(process.cwd(), config.ledgerPath)
    if (fs.existsSync(ledgerDir)) {
      console.log(`[PASS] Ledger directory verified at: ${config.ledgerPath}`)
    } else {
      console.warn(`[WARN] Ledger directory not found at: ${config.ledgerPath}`)
    }
  } catch (err) {
    console.error('[FAIL] Ledger error:', (err as Error).message)
    failures++
  }

  // 6. Check markers
  const agentsPath = path.resolve(process.cwd(), 'AGENTS.md')
  const claudePath = path.resolve(process.cwd(), 'CLAUDE.md')
  if (fs.existsSync(agentsPath) && fs.existsSync(claudePath)) {
    console.log('[PASS] Agent integration markers verified (AGENTS.md, CLAUDE.md).')
  } else {
    console.warn('[WARN] Missing one or more integration markers.')
  }

  if (failures === 0) {
    console.log('\nAll Esc doctor checks passed successfully!')
  } else {
    console.error(`\nEsc doctor completed with ${failures} failure(s).`)
    process.exit(1)
  }
}