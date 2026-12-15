import * as fs from 'fs'
import * as path from 'path'
import { loadConfig, Config } from '../config'
import { DB, Scanner, Graph, Packer, SyncOrchestrator } from '@esc/dictionary'
import { syncFile, deleteFileFromSync } from './sync'

const IGNORED_DIRS = new Set([
  'node_modules',
  '.esc',
  'dist',
  '.git',
  '.next',
  'build',
  'coverage',
  '.turbo',
])

export async function cmdWatch(subcommand?: string, args: string[] = []): Promise<void> {
  const projectRoot = process.cwd()
  const orchestrator = new SyncOrchestrator({ projectRoot })

  if (subcommand === 'status') {
    const isJson = args.includes('--format') && args[args.indexOf('--format') + 1] === 'json'
    const status = orchestrator.getStatus()
    if (isJson) {
      console.log(JSON.stringify(status, null, 2))
    } else {
      console.log(`[esc watch status]`)
      console.log(`  Enabled:               ${status.enabled}`)
      console.log(`  Running:               ${status.running}`)
      if (status.pid) {
        console.log(`  Process ID (PID):      ${status.pid}`)
      }
      console.log(`  Mode:                  ${status.mode}`)
      console.log(`  Scope:                 ${status.scope}`)
      console.log(`  Pending changes:       ${status.pendingCount}`)
      console.log(`  Last Reconciled:       ${status.lastReconciledAt ?? 'never'}`)
      console.log(`  Last Graph Revision:   ${status.lastCommittedRevision ?? 'none'}`)
      console.log(`  Source Fingerprint:    ${status.sourceFingerprint ? status.sourceFingerprint.slice(0, 16) + '...' : 'none'}`)
    }
    process.exit(0)
  }

  if (subcommand === 'enable') {
    const scopeIdx = args.indexOf('--scope')
    const scope = scopeIdx !== -1 && args[scopeIdx + 1] ? args[scopeIdx + 1] : '.'
    console.log(`[esc watch enable] Registering project watcher service...`)
    console.log(`  Watched Root:  ${path.resolve(projectRoot, scope)}`)
    console.log(`  Policy:        Hybrid sync (deterministic model-free structural refresh)`)
    console.log(`  Ignore List:   node_modules, .esc, .git, dist, .next, build, .env*`)
    console.log(`  Resource Use:  Local background watch thread with debounced FS notifications`)
    const status = await orchestrator.enable({ scope })
    console.log(`[esc watch enable] Watcher enabled. Status: ${status.running ? 'running' : 'registered'}`)
    process.exit(0)
  }

  if (subcommand === 'disable') {
    await orchestrator.disable()
    console.log(`[esc watch disable] Watcher disabled and process lease released.`)
    process.exit(0)
  }

  if (subcommand === 'reconcile') {
    const scopeIdx = args.indexOf('--scope')
    const _scope = scopeIdx !== -1 && args[scopeIdx + 1] ? args[scopeIdx + 1] : '.'
    console.log(`[esc watch reconcile] Performing deterministic source hash reconciliation...`)
    const result = await orchestrator.reconcile()
    console.log(`[esc watch reconcile] Reconciliation completed.`)
    console.log(`  Changed:             ${result.reconciled}`)
    console.log(`  Source Fingerprint:  ${result.fingerprint.slice(0, 16)}...`)
    if (result.revision !== undefined) {
      console.log(`  Committed Revision:  ${result.revision}`)
    }
    process.exit(0)
  }

  // Continuous interactive watch daemon mode
  const config: Config = loadConfig()
  console.log(`[esc watch] Starting real-time incremental watcher at: ${projectRoot}`)
  const db = new DB(config.databasePath)
  const scanner = new Scanner(projectRoot, config.concurrency)
  const graph = new Graph()
  const packer = new Packer(graph, db)

  const pendingUpdates = new Map<string, NodeJS.Timeout>()
  const DEBOUNCE_MS = 80

  const shouldIgnore = (filePath: string): boolean => {
    const parts = filePath.replace(/\\/g, '/').split('/')
    return parts.some((p) => IGNORED_DIRS.has(p))
  }

  const processChange = async (filename: string) => {
    const fullPath = path.resolve(projectRoot, filename).replace(/\\/g, '/')
    const relPath = path.relative(projectRoot, fullPath).replace(/\\/g, '/')

    if (shouldIgnore(relPath)) return

    const startTime = Date.now()
    if (fs.existsSync(fullPath)) {
      try {
        const stat = fs.statSync(fullPath)
        if (stat.isDirectory()) return

        await syncFile(fullPath, projectRoot, db, scanner, packer)
        const elapsed = Date.now() - startTime
        const nodeCount = db.getNodes3D().length
        console.log(`[esc watch] ~ Hot-synced ${relPath} (${elapsed}ms) | 3D Nodes: ${nodeCount}`)
      } catch {
        // Silently skip transient locks
      }
    } else {
      deleteFileFromSync(fullPath, db)
      console.log(`[esc watch] - Removed ${relPath} from 3D Knowledge Graph`)
    }
  }

  try {
    const watcher = fs.watch(projectRoot, { recursive: true }, (_eventType, filename) => {
      if (!filename) return
      const normalized = filename.replace(/\\/g, '/')
      if (shouldIgnore(normalized)) return

      const existing = pendingUpdates.get(normalized)
      if (existing) clearTimeout(existing)

      const timer = setTimeout(() => {
        pendingUpdates.delete(normalized)
        processChange(normalized)
      }, DEBOUNCE_MS)

      pendingUpdates.set(normalized, timer)
    })

    console.log(`[esc watch] Watching for file changes (Debounce: ${DEBOUNCE_MS}ms). Press Ctrl+C to stop.`)

    const cleanup = () => {
      console.log('\n[esc watch] Shutting down watcher...')
      watcher.close()
      db.close()
      process.exit(0)
    }

    process.on('SIGINT', cleanup)
    process.on('SIGTERM', cleanup)
  } catch (err) {
    console.error(`[esc watch] Error initializing file watcher:`, err)
    db.close()
  }
}
