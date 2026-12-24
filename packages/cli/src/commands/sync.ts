import * as fs from 'fs'
import * as path from 'path'
import * as crypto from 'crypto'
import { loadConfig, Config } from '../config'
import {
  Scanner,
  isMapCurrent,
  DB,
  Pipeline,
  JsonlStore,
  parseTypescriptFile,
  parsePythonFile,
  extractRoutes,
  extractModels,
  extractEnvVars,
  extractAuthSignals,
  extractUIElements,
  extractLogicFlows,
  renderMermaidFlowchart,
  Packer,
} from '@esc/dictionary'
import { commitProjectRevision } from './revision-helper'
import { restoreDecisionCards } from '../memory'

interface SyncOptions {
  'no-llm'?: boolean
  yes?: boolean
  subcommand?: string
  format?: string
  /** Read every file again, not only the ones that changed. */
  readAll?: boolean
}

function deterministicCoords(nodeId: string): { x: number; y: number } {
  const hash = crypto.createHash('sha256').update(nodeId).digest()
  return {
    x: (hash[0] % 80) + 10,
    y: (hash[1] % 80) + 10,
  }
}

export function resolveImportTarget(fromFile: string, specifier: string, projectRoot: string): string {
  if (specifier.startsWith('.')) {
    const dir = path.dirname(fromFile)
    const baseCandidate = path.resolve(dir, specifier)
    const extensions = ['', '.ts', '.tsx', '.js', '.jsx', '.d.ts', '/index.ts', '/index.tsx', '/index.js']
    for (const ext of extensions) {
      const candidate = (baseCandidate + ext).replace(/\\/g, '/')
      try {
        if (fs.existsSync(candidate) && !fs.statSync(candidate).isDirectory()) {
          return candidate
        }
      } catch {}
    }
    return baseCandidate.replace(/\\/g, '/')
  }

  if (specifier.startsWith('@esc/')) {
    const pkgName = specifier.replace('@esc/', '')
    const pkgSrc = path.join(projectRoot, 'packages', pkgName, 'src', 'index.ts').replace(/\\/g, '/')
    if (fs.existsSync(pkgSrc)) {
      return pkgSrc
    }
  }

  return `external:${specifier}`
}

export async function syncFile(
  fullPath: string,
  projectRoot: string,
  db: DB,
  scanner: Scanner,
  packer: Packer
): Promise<void> {
  const relPath = path.relative(projectRoot, fullPath).replace(/\\/g, '/')
  if (!fs.existsSync(fullPath)) return

  const stat = fs.statSync(fullPath)
  const hash = scanner.computeHash(fullPath)
  db.clearFile3DArtifacts(fullPath)
  db.insertFile(hash, fullPath, stat.size, stat.mtimeMs, 'unchanged')

  // Use the existing Python parser for the CLI path as well as the pipeline.
  if (relPath.endsWith('.py')) {
    const parsed = await parsePythonFile(fullPath)
    db.clearSymbolsForFile(fullPath)
    db.clearRoutesForFile(fullPath)
    db.clearModelsForFile(fullPath)
    if (parsed) {
      for (const symbol of parsed.symbols) {
        db.insertSymbol(fullPath, symbol.name, symbol.kind, symbol.signature, symbol.startLine, symbol.endLine, hash)
      }
      for (const route of parsed.routes) {
        db.insertRoute(route.method, route.path, fullPath, route.handler, route.auth, route.line)
      }
      for (const model of parsed.models) {
        db.insertModel(model.name, fullPath, JSON.stringify(model.tables), JSON.stringify([...model.columns.values()]), model.tenantKey)
      }
    }
  }

  // 1. Extract AST Symbols, Imports, and Exports (for TS/JS files)
  if (/\.(ts|tsx|js|jsx|mjs|cjs)$/.test(relPath)) {
    try {
      const parsed = await parseTypescriptFile(fullPath)
      if (parsed) {
        db.clearSymbolsForFile(fullPath)
        for (const s of parsed.symbols) {
          db.insertSymbol(fullPath, s.name, s.kind, s.signature, s.startLine, s.endLine, hash)

          const symNodeId = `${fullPath}:${s.name}`
          const symCoords = deterministicCoords(symNodeId)
          // Register backend/interface 3D node
          db.insertNode3D(
            symNodeId,
            'backend',
            'service',
            s.name,
            symCoords.x,
            symCoords.y,
            2, // Z = 2 (Backend)
            fullPath,
            s.startLine,
            { signature: s.signature, kind: s.kind }
          )
        }

        db.clearEdgesForFile(fullPath)
        for (const imp of parsed.imports) {
          const resolvedTarget = resolveImportTarget(fullPath, imp.source, projectRoot)
          db.insertEdgeWithEvidence(
            fullPath,
            resolvedTarget,
            'import',
            [
              {
                kind: 'static',
                method: 'ast',
                file: fullPath,
                parser: 'typescript',
                confidence: 1.0,
              },
            ],
            1.0
          )
        }
      }
    } catch {
      // Silently skip non-critical parse errors
    }

    // 2. Extract Routes
    try {
      const routes = await extractRoutes(fullPath)
      if (routes.length > 0) {
        db.clearRoutesForFile(fullPath)
        for (const r of routes) {
          db.insertRoute(r.method, r.path, fullPath, r.handler, r.auth, r.line)

          // Register API 3D node
          const routeNodeId = `route:${r.method}:${r.path}`
          const routeCoords = deterministicCoords(routeNodeId)
          db.insertNode3D(
            routeNodeId,
            'api',
            'route',
            `${r.method} ${r.path}`,
            routeCoords.x,
            routeCoords.y,
            1, // Z = 1 (Interface / API)
            fullPath,
            r.line,
            { method: r.method, path: r.path, auth: r.auth }
          )
        }
      }
    } catch {
      // Ignore
    }

    // 3. Extract Auth Signals
    try {
      const authSignals = await extractAuthSignals(fullPath)
      if (authSignals.length > 0) {
        db.clearAuthSignalsForFile(fullPath)
        for (const a of authSignals) {
          db.insertAuthSignal(a.type, a.name, fullPath, a.line, a.authLevel)

          const authNodeId = `auth:${fullPath}:${a.line}`
          const authCoords = deterministicCoords(authNodeId)
          db.insertNode3D(
            authNodeId,
            'api',
            'guard',
            `Guard: ${a.name} (${a.authLevel})`,
            authCoords.x,
            authCoords.y,
            1,
            fullPath,
            a.line,
            { type: a.type, authLevel: a.authLevel }
          )
        }
      }
    } catch {
      // Ignore
    }

    // 4. Extract Control Flows & Flowcharts
    try {
      const flows = await extractLogicFlows(fullPath)
      for (const flow of flows) {
        const mermaidChart = renderMermaidFlowchart(flow)
        db.saveFlow(flow.id, flow.name, flow.trigger, flow.file, flow.line, mermaidChart, flow.steps)

        const flowCoords = deterministicCoords(flow.id)
        // Add flow node
        db.insertNode3D(
          flow.id,
          'backend',
          'flow',
          `Flow: ${flow.name}()`,
          flowCoords.x,
          flowCoords.y,
          2,
          flow.file,
          flow.line,
          { stepsCount: flow.steps.length }
        )
      }
    } catch {
      // Ignore
    }
  }

  // 5. Extract Frontend UI Elements (Pages, Components, Buttons, Cards, Values)
  if (/\.(tsx|jsx)$/.test(relPath)) {
    try {
      const uiComponents = await extractUIElements(fullPath)
      for (const comp of uiComponents) {
        const compNodeId = comp.id
        const compType = comp.isPage ? 'page' : 'component'
        const compCoords = deterministicCoords(compNodeId)

        // 3D Node for Component / Page (Z = 0)
        db.insertNode3D(
          compNodeId,
          'frontend',
          compType,
          comp.name,
          compCoords.x,
          compCoords.y,
          0, // Z = 0 (Frontend)
          fullPath,
          comp.line,
          { isPage: comp.isPage, routePath: comp.routePath }
        )

        const allRoutes = db.getRoutes()
        // Extract child elements (buttons, cards, inputs)
        for (const el of comp.elements) {
          const elNodeId = el.id
          const elCoords = deterministicCoords(elNodeId)
          db.insertNode3D(
            elNodeId,
            'frontend',
            'element',
            `${el.tag}: ${el.label}`,
            elCoords.x,
            elCoords.y,
            0,
            fullPath,
            el.line,
            { tag: el.tag, label: el.label }
          )

          // Edge: Component -> renders -> Element
          db.insertEdge3D(compNodeId, elNodeId, 'renders', `renders <${el.tag}>`)

          // Edge: Element -> triggers API Call (Cross-layer Z=0 -> Z=1)
          for (const handler of el.eventHandlers) {
            for (const apiCall of handler.apiCalls) {
              const matchedRoutes = allRoutes.filter(
                (r) => String(r.path) === apiCall || String(r.path).endsWith(apiCall)
              )
              if (matchedRoutes.length > 0) {
                for (const mr of matchedRoutes) {
                  db.insertEdge3D(
                    elNodeId,
                    `route:${mr.method}:${mr.path}`,
                    'triggers',
                    `onClick triggers ${mr.method} ${apiCall}`
                  )
                }
              } else {
                db.insertEdge3D(elNodeId, `route:ANY:${apiCall}`, 'triggers', `onClick triggers ${apiCall}`)
              }
            }
          }
        }

        // Extract reactive state values
        for (const val of comp.stateValues) {
          const valNodeId = `${compNodeId}:val:${val.name}`
          const valCoords = deterministicCoords(valNodeId)
          db.insertNode3D(
            valNodeId,
            'frontend',
            'value',
            `Value: ${val.name} (init: ${val.initialValue})`,
            valCoords.x,
            valCoords.y,
            0,
            fullPath,
            val.line,
            { initial: val.initialValue }
          )
          db.insertEdge3D(compNodeId, valNodeId, 'contains', 'state value')
        }
      }
    } catch {
      // Ignore
    }
  }

  // 6. Extract Models (Prisma / Drizzle / SQL)
  if (/\.(prisma|ts|js|sql)$/.test(relPath)) {
    try {
      const models = await extractModels(fullPath)
      if (models.length > 0) {
        db.clearModelsForFile(fullPath)
        for (const m of models) {
          const cols = Array.from(m.columns.values())
          db.insertModel(m.name, fullPath, JSON.stringify(m.tables), JSON.stringify(cols), m.tenantKey)

          const modelNodeId = `model:${m.name}`
          const modelCoords = deterministicCoords(modelNodeId)
          db.insertNode3D(
            modelNodeId,
            'backend',
            'model',
            `Model: ${m.name}`,
            modelCoords.x,
            modelCoords.y,
            2, // Z = 2 (Backend Data)
            fullPath,
            0,
            { tenantKey: m.tenantKey, tables: m.tables }
          )

          // Connect columns
          for (const c of cols) {
            const colNodeId = `${modelNodeId}:${c.name}`
            const colCoords = deterministicCoords(colNodeId)
            db.insertNode3D(
              colNodeId,
              'backend',
              'column',
              `Column: ${m.name}.${c.name} (${c.type})`,
              colCoords.x,
              colCoords.y,
              2,
              fullPath,
              0,
              { type: c.type, optional: c.optional }
            )
            db.insertEdge3D(modelNodeId, colNodeId, 'contains', 'has column')
          }
        }
      }
    } catch {
      // Ignore
    }
  }

  // 7. Extract Environment Variables
  try {
    const envVars = await extractEnvVars(fullPath)
    for (const e of envVars) {
      db.upsertEnvVar(e.name, fullPath, e.usage, e.line)

      const envNodeId = `env:${e.name}`
      const envCoords = deterministicCoords(envNodeId)
      db.insertNode3D(
        envNodeId,
        'backend',
        'env',
        `Env: ${e.name}`,
        envCoords.x,
        envCoords.y,
        2,
        fullPath,
        e.line,
        { usage: e.usage }
      )
    }
  } catch {
    // Ignore
  }

  // 8. Generate and save File Card
  try {
    const card = packer.packFileCard(fullPath)
    db.insertCard(card.id, card.type, card.title, card.content, hash, card.confidence)
  } catch {
    // Ignore
  }
}

export function deleteFileFromSync(fullPath: string, db: DB): void {
  db.deleteFile(fullPath)
}

export async function cmdSync(options: SyncOptions = {}): Promise<void> {
  const projectRoot = process.cwd()

  // Handle v1.3 subcommands: esc sync pending [--format json]
  if (options.subcommand === 'pending' || process.argv.slice(2).includes('pending')) {
    const isJson =
      options.format === 'json' ||
      (process.argv.includes('--format') && process.argv[process.argv.indexOf('--format') + 1] === 'json')
    const requestsFile = path.join(projectRoot, '.esc', 'sync', 'assessment-requests.json')
    let pending: any[] = []
    if (fs.existsSync(requestsFile)) {
      try {
        const raw = JSON.parse(fs.readFileSync(requestsFile, 'utf-8'))
        pending = raw.filter((r: any) => r.state === 'pending_agent' || r.state === 'offered')
      } catch {
        // Corrupt file
      }
    }

    if (isJson) {
      console.log(JSON.stringify({ pendingRequests: pending, count: pending.length }, null, 2))
    } else {
      console.log(`[esc sync pending] Pending semantic assessment requests: ${pending.length}`)
      for (const p of pending) {
        console.log(`  - ${p.requestId} (ChangeSet: ${p.changeSetId}, Task: ${p.taskId ?? 'none'}, Reason: ${p.reason})`)
      }
    }
    return
  }

  const config: Config = loadConfig()
  console.log(`[esc sync] Scanning project at: ${projectRoot}`)

  const db = new DB(config.databasePath)
  try {
    const scanner = new Scanner(projectRoot, config.concurrency, undefined, config.ignore)
    const existingFiles = db.getFiles()
    const result = scanner.scan(existingFiles)

    console.log(
      `[esc sync] Change set: +${result.added.length} added, ~${result.modified.length} modified, -${result.deleted.length} deleted, =${result.unchanged.length} unchanged`
    )

    const hasChanges =
      result.added.length + result.modified.length + result.deleted.length > 0
    const preStore = new JsonlStore(projectRoot)
    const needsCanonicalSync =
      hasChanges ||
      options.readAll ||
      !isMapCurrent(projectRoot) ||
      (preStore.getStats().filesIndexed === 0 && result.all.length > 0) ||
      (!fs.existsSync(path.join(projectRoot, '.esc', 'HEAD')) && result.all.length > 0)

    if (needsCanonicalSync) {
      db.close()
      const pipeline = new Pipeline({
        projectRoot,
        fullScan: false,
        readAll: options.readAll,
        noLlm: Boolean(options['no-llm'] ?? config.noLlm),
        skipRevisionAppend: true,
      })
      let pRes
      try {
        pRes = await pipeline.run()
      } finally {
        pipeline.close()
      }
      await commitProjectRevision(projectRoot, 'esc:cli:sync', 'cli', pRes.revisionId, 'main')
      const dbSummary = new DB(config.databasePath)
      try {
        restoreDecisionCards(projectRoot, dbSummary)
        const nodes3D = dbSummary.getNodes3D()
        const edges3D = dbSummary.getEdges3D()
        const flows = dbSummary.getFlows()
        console.log(
          `[esc sync] 3D Graph & Flow Engine mapped: ${nodes3D.length} 3D nodes (Z=0,1,2), ${edges3D.length} connections, ${flows.length} logic flowcharts.`
        )
      } finally {
        dbSummary.close()
      }
      return
    }

    restoreDecisionCards(projectRoot, db)
    const nodes3D = db.getNodes3D()
    const edges3D = db.getEdges3D()
    const flows = db.getFlows()

    console.log(
      `[esc sync] 3D Graph & Flow Engine mapped: ${nodes3D.length} 3D nodes (Z=0,1,2), ${edges3D.length} connections, ${flows.length} logic flowcharts.`
    )
  } finally {
    try {
      db.close()
    } catch {
      // already closed after pipeline swap
    }
  }
}
