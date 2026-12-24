import * as fs from 'fs'
import * as path from 'path'
import { SyncOrchestrator } from '@esc/dictionary'
import { loadConfig, requireProject } from '../config'
import { updateMap } from './revision-helper'

const DEBOUNCE_MS = 200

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

  // Stay open and update the map after every change
  requireProject(projectRoot)
  const { noLlm } = loadConfig({}, projectRoot)
  const changed = new Set<string>()
  let timer: NodeJS.Timeout | undefined
  let updating = false

  const update = async () => {
    if (updating) return // Changes made meanwhile are picked up when this update ends
    updating = true
    while (changed.size > 0) {
      const files = [...changed]
      changed.clear()
      const started = Date.now()
      try {
        const { revision, stats } = await updateMap(projectRoot, { noLlm })
        const names = files.length > 3 ? `${files.length} files` : files.join(', ')
        console.log(`[esc watch] Updated ${names} (${Date.now() - started}ms) | rev-${revision}, ${stats.symbolsExtracted} symbols`)
      } catch (err) {
        console.error(`[esc watch] Update failed, the next change tries again: ${(err as Error).message}`)
      }
    }
    updating = false
  }

  console.log(`[esc watch] Starting real-time incremental watcher at: ${projectRoot}`)
  const watcher = fs.watch(projectRoot, { recursive: true }, (_eventType, filename) => {
    const file = filename?.replace(/\\/g, '/')
    if (!file || file.split('/').some((part) => IGNORED_DIRS.has(part))) return
    try {
      if (fs.statSync(path.join(projectRoot, file)).isDirectory()) return
    } catch {
      // Deleted, which is a change too
    }
    changed.add(file)
    clearTimeout(timer)
    timer = setTimeout(update, DEBOUNCE_MS)
  })
  console.log(`[esc watch] Watching for file changes (Debounce: ${DEBOUNCE_MS}ms). Press Ctrl+C to stop.`)

  const stop = () => {
    console.log('\n[esc watch] Shutting down watcher...')
    watcher.close()
    process.exit(0)
  }
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)
}
