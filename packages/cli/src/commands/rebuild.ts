import * as fs from 'fs'
import { loadConfig } from '../config'
import { cmdSync } from './sync'

export async function cmdRebuild(): Promise<void> {
  const config = loadConfig()
  console.log('[esc rebuild] Rebuilding derived knowledge data from code and ledger...')

  // Delete existing database file and SQLite WAL/SHM sidecars cleanly
  for (const suffix of ['', '-wal', '-shm']) {
    const candidate = `${config.databasePath}${suffix}`
    if (fs.existsSync(candidate)) {
      try {
        fs.unlinkSync(candidate)
        if (suffix === '') {
          console.log(`[esc rebuild] Cleared existing derived database at ${candidate}`)
        }
      } catch (err) {
        throw new Error(`Failed to remove ${candidate}: ${(err as Error).message}`)
      }
    }
  }

  // Run full sync to recreate all derived knowledge
  await cmdSync({ readAll: true })
  console.log('[esc rebuild] Rebuild complete.')
}