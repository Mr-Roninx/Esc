import * as fs from 'fs'
import * as path from 'path'
import { execSync } from 'child_process'
import { Scanner, ScanResult } from '../scan/scanner'
import { scanManifests } from '../scan/manifest'
import { parseTypescriptFile } from '../parse/index'
import { parsePythonFile } from '../parse/python'
import { extractRoutes } from '../extract/routes'
import { extractModels } from '../extract/models'
import { extractEnvVars } from '../extract/env-vars'
import { extractLogicFlows } from '../extract/flow'
import { extractAuthSignals, AuthSignal } from '../extract/auth'
import { extractUIElements, UIComponentInfo } from '../extract/ui'
import * as crypto from 'crypto'
import { Enricher } from '../llm/enricher'
import type { LLMConfig } from '../llm/provider'
import { JsonlStore } from '../store/jsonl'
import { DB } from '../store/db'
import { FileNode, SymbolNode, RouteNode, DatastoreNode, ConfigNode, FlowNode, isFileNode } from '../model/node-types'

import type { Edge } from '../model/edge-types'
import { AdapterRegistry } from '../adapters/registry'
import { FileDescriptor } from '../adapters/types'
import { ArchitectureRuleEngine } from '../rules/engine'
import { SavedByFile } from '../core/file-cache'
import { startUpdate, unfinishedUpdates } from '../core/unfinished'
import { Projection } from '../store/projection'
import { codeSymbols } from '../link/code'
import { hasCurrentUsageLinks, isUsageEdge, UsageLinker } from '../link/usage-linker'
import { USAGE_FILE } from '../link/usages'
import { fileWords } from '../retrieval/words'

export interface PipelineOptions {
  projectRoot: string
  fullScan?: boolean
  /** Read every file again, not only the ones that changed. */
  readAll?: boolean
  noLlm?: boolean
  concurrency?: number
  scope?: string
  targetFiles?: string[]
  skipRevisionAppend?: boolean
  llmConfig?: LLMConfig
}

export interface StageResult {
  stage: string
  processed: number
  changed: number
  errors: string[]
}

export interface PipelineResult {
  revisionId: string
  stages: StageResult[]
  stats: {
    filesIndexed: number
    symbolsExtracted: number
    routesFound: number
    edgesCreated: number
  }
}

/** Login checks and screens. They are kept per file, because an update reads only the files that changed. */
interface FoundInFile {
  auth: AuthSignal[]
  ui: UIComponentInfo[]
}
const foundInFiles = (root: string) => new SavedByFile<FoundInFile>(root, 'screens', 4)

/** False when the map is from an older version, incomplete or damaged, so it needs one more sync. */
export function isMapCurrent(root: string): boolean {
  return (
    hasCurrentUsageLinks(root) &&
    fileWords(root).load() !== null &&
    foundInFiles(root).load() !== null &&
    unfinishedUpdates(root).length === 0 &&
    !new JsonlStore(root).isDamaged()
  )
}

export class Pipeline {
  private readonly root: string
  private readonly store: JsonlStore
  private readonly db: DB
  private readonly scanner: Scanner
  private readonly options: Required<PipelineOptions>
  private readonly adapterRegistry: AdapterRegistry = new AdapterRegistry()
  private pathAliases: Map<string, string[]> = new Map()
  private dartPackages: Map<string, string> = new Map()
  private goModules: Array<{ modulePath: string; rootDir: string }> = []
  private indexedFilePaths: Set<string> = new Set()
  private changedNodeIds = new Map<string, { action: 'added' | 'modified' | 'removed'; kind: any }>()
  private changedEdgeRecords = new Map<string, { action: 'added' | 'modified' | 'removed'; kind: any }>()
  private preRunNodeIds = new Set<string>()
  private preRunEdgeKeys = new Set<string>()
  private extractedFlowDetails = new Map<string, { file: string; line: number; steps: any[] }>()
  private foundInFile = new Map<string, FoundInFile>()
  private readAll = false

  constructor(options: PipelineOptions) {
    this.root = path.resolve(options.projectRoot)
    this.store = new JsonlStore(this.root)
    const configPath = path.join(this.root, '.esc', 'config.json')
    const dbPath = fs.existsSync(configPath)
      ? JSON.parse(fs.readFileSync(configPath, 'utf-8')).databasePath ?? '.esc/database.sqlite'
      : '.esc/database.sqlite'
    this.db = new DB(path.join(this.root, dbPath))
    this.scanner = new Scanner(this.root, options.concurrency ?? 4, options.scope)
    this.options = {
      projectRoot: this.root,
      fullScan: options.fullScan ?? false,
      readAll: options.readAll ?? false,
      noLlm: options.noLlm ?? false,
      concurrency: options.concurrency ?? 4,
      scope: options.scope,
      targetFiles: options.targetFiles,
      skipRevisionAppend: options.skipRevisionAppend ?? false,
      llmConfig: options.llmConfig,
    } as any
  }

  async run(): Promise<PipelineResult> {
    // An update that stopped halfway may have saved a file as read without reading it
    const unfinished = unfinishedUpdates(this.root)
    this.readAll = Boolean(this.options.readAll) || unfinished.length > 0 || this.store.isDamaged()
    const finish = startUpdate(this.root, unfinished)
    this.store.dropDamagedLines()

    const stages: StageResult[] = []
    this.changedNodeIds.clear()
    this.changedEdgeRecords.clear()
    this.extractedFlowDetails.clear()
    this.preRunNodeIds = new Set(this.store.getNodes().map((n) => n.id))
    this.preRunEdgeKeys = new Set(this.store.getEdges().map((e) => `${e.from}->${e.to}->${e.kind}`))

    const { stageResult: scanStage, scanFiles } = await this.stageScan()
    stages.push(scanStage)

    const parseResult = await this.stageParse(scanFiles)
    stages.push(parseResult)

    const linkResult = await this.stageLink()
    stages.push(linkResult)

    const enrichResult = await this.stageEnrich()
    stages.push(enrichResult)

    const validateResult = await this.stageValidateAndCommit()
    stages.push(validateResult)

    const stats = this.store.getStats()
    const revisionId = this.store.getRevisions().at(-1)?.id ?? 'rev-0'
    finish()

    return {
      revisionId,
      stages,
      stats: {
        filesIndexed: stats.filesIndexed,
        symbolsExtracted: this.store.getNodes('symbol').length,
        routesFound: this.store.getNodes('route').length,
        edgesCreated: stats.totalEdges,
      },
    }
  }

  private async stageScan(): Promise<{
    stageResult: StageResult
    scanFiles: ScanResult
  }> {
    // 1. Scan manifests (package.json, tsconfig.json, pyproject.toml, go.mod, pubspec.yaml, pom.xml, gradle)
    const manifest = scanManifests(this.root)
    this.pathAliases = manifest.pathAliases
    this.dartPackages = manifest.dartPackages ?? new Map()
    this.goModules = manifest.goModules ?? []

    // Upsert project node
    this.store.upsertNode(manifest.project)

    // Upsert external nodes and depends_on edges from project in a single batch
    if (manifest.externals.length > 0) {
      this.store.upsertNodes(manifest.externals)
      this.store.upsertEdges(
        manifest.externals.map((ext) => ({
          from: manifest.project.id,
          to: ext.id,
          kind: 'depends_on' as const,
          source: 'parsed' as const,
          resolved: true,
        }))
      )
    }

    // 2. Scan file tree (always check existing file nodes to detect deletions even on fullScan)
    const existingNodesMap = this.store.getNodes('file').reduce<Map<string, { hash: string }>>((map, node) => {
      if (node.kind === 'file') {
        map.set(node.path, { hash: node.hash })
      }
      return map
    }, new Map())

    const result = this.options.fullScan
      ? (() => {
          const full = this.scanner.scan(undefined)
          const diskSet = new Set(full.all)
          const normScope =
            this.options.scope && this.options.scope !== '.'
              ? this.options.scope.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/$/, '')
              : null
          for (const [recordedPath] of existingNodesMap) {
            if (normScope && recordedPath !== normScope && !recordedPath.startsWith(`${normScope}/`)) continue
            if (!diskSet.has(recordedPath)) {
              full.deleted.push(recordedPath)
            }
          }
          return full
        })()
      : this.scanner.scan(existingNodesMap, this.options.targetFiles)

    // 3. Move detection: match basename + comparable size/content between deleted and added files
    const movedFiles = new Map<string, string>() // added -> deleted
    if (result.deleted.length > 0 && result.added.length > 0) {
      for (const deletedRel of result.deleted) {
        const deletedNode = this.store.getNode(`file:${deletedRel}`)
        if (!deletedNode || !isFileNode(deletedNode)) continue

        for (const addedRel of result.added) {
          if (movedFiles.has(addedRel)) continue
          const addedFull = path.join(this.root, addedRel)
          const addedSize = fs.existsSync(addedFull) ? fs.statSync(addedFull).size : -1
          const sameBasename = path.basename(deletedRel) === path.basename(addedRel)
          const closeSize =
            deletedNode.size > 0 &&
            addedSize >= 0 &&
            Math.abs(deletedNode.size - addedSize) <= Math.max(64, deletedNode.size * 0.25)
          if (sameBasename && (closeSize || deletedNode.size === 0)) {
            movedFiles.set(addedRel, deletedRel)
            break
          }
        }
      }
    }

    // 4. Batch upsert added & modified files
    const scannedFileNodes: FileNode[] = []
    for (const relPath of result.added) {
      const fullPath = path.join(this.root, relPath)
      const hash = this.scanner.computeHash(fullPath)
      const stat = fs.existsSync(fullPath) ? fs.statSync(fullPath) : null
      const language = this.detectLanguage(relPath)

      // Check if this was a moved file
      let inheritedPurpose: { text: string; source: 'parsed' | 'inferred' | 'declared' } = {
        text: '',
        source: 'parsed',
      }
      let inheritedInvariants: string[] = []
      let inheritedUsecases: string[] = []

      const oldRel = movedFiles.get(relPath)
      if (oldRel) {
        const oldNode = this.store.getNode(`file:${oldRel}`)
        if (oldNode && isFileNode(oldNode)) {
          inheritedPurpose = oldNode.purpose
          inheritedInvariants = oldNode.invariants
          inheritedUsecases = oldNode.usecases
        }
      }

      const fileNode: FileNode = {
        kind: 'file',
        id: `file:${relPath}`,
        path: relPath,
        language,
        hash,
        size: stat?.size ?? 0,
        purpose: inheritedPurpose,
        exports: [],
        imports: [],
        importedBy: [],
        reads: [],
        writes: [],
        usecases: inheritedUsecases,
        invariants: inheritedInvariants,
        changeRisk: 'LOW',
        lastAnalyzed: new Date().toISOString(),
        source: 'parsed',
      }
      scannedFileNodes.push(fileNode)
      this.changedNodeIds.set(fileNode.id, { action: 'added', kind: 'file' })
    }

    // 5. Update modified files
    for (const relPath of result.modified) {
      const fullPath = path.join(this.root, relPath)
      const hash = this.scanner.computeHash(fullPath)
      const stat = fs.existsSync(fullPath) ? fs.statSync(fullPath) : null
      const language = this.detectLanguage(relPath)

      const existingNode = this.store.getNode(`file:${relPath}`)
      const isFile = existingNode && isFileNode(existingNode)

      const fileNode: FileNode = {
        kind: 'file',
        id: `file:${relPath}`,
        path: relPath,
        language,
        hash,
        size: stat?.size ?? 0,
        purpose: isFile ? existingNode.purpose : { text: '', source: 'parsed' },
        exports: isFile ? existingNode.exports : [],
        imports: isFile ? existingNode.imports : [],
        importedBy: isFile ? existingNode.importedBy : [],
        reads: isFile ? existingNode.reads : [],
        writes: isFile ? existingNode.writes : [],
        usecases: isFile ? existingNode.usecases : [],
        invariants: isFile ? existingNode.invariants : [],
        changeRisk: isFile ? existingNode.changeRisk : 'LOW',
        lastAnalyzed: new Date().toISOString(),
        source: 'parsed',
      }
      scannedFileNodes.push(fileNode)
      this.changedNodeIds.set(fileNode.id, { action: 'modified', kind: 'file' })
    }
    if (scannedFileNodes.length > 0) {
      this.store.upsertNodes(scannedFileNodes)
    }

    // 6. Batch delete removed files and all of their derived nodes & edges
    if (result.deleted.length > 0) {
      this.purgeFilesBatch(result.deleted, true)
      this.store.deleteNodes(result.deleted.map((relPath) => `file:${relPath}`))
      for (const relPath of result.deleted) {
        this.changedNodeIds.set(`file:${relPath}`, { action: 'removed', kind: 'file' })
      }
    }

    return {
      stageResult: {
        stage: 'scan',
        processed: result.all.length,
        changed: result.added.length + result.modified.length + result.deleted.length,
        errors: [],
      },
      scanFiles: result,
    }
  }

  private async stageParse(scanResult: ScanResult): Promise<StageResult> {
    this.indexedFilePaths = new Set(this.store.getNodes<FileNode>('file').map((file) => file.path.replace(/\\/g, '/')))
    const saved = this.readAll ? null : foundInFiles(this.root).load()
    // Mapped by an older version, incomplete, or the cache was deleted: read every file once
    const toProcess = saved
      ? [...scanResult.added, ...scanResult.modified]
      : this.store.getNodes('file').filter(isFileNode).map((file) => file.path)
    this.foundInFile = new Map(Object.entries(saved ?? {}).map(([file, { value }]) => [file, value]))
    for (const file of scanResult.deleted) this.foundInFile.delete(file)
    const result = await this.parseFiles(toProcess)
    if (!saved || toProcess.length + scanResult.deleted.length > 0) {
      foundInFiles(this.root).save(
        Object.fromEntries([...this.foundInFile].map(([file, value]) => [file, { hash: '', value }]))
      )
    }
    return result
  }

  private async parseFiles(toProcess: string[]): Promise<StageResult> {
    let processed = 0
    const errors: string[] = []

    if (toProcess.length === 0) {
      return { stage: 'parse', processed: 0, changed: 0, errors }
    }

    // Batch purge previous AST/edge artifacts across all changed files in one store pass
    this.purgeFilesBatch(toProcess, false)

    const knownExternalIds = new Set(this.store.getNodes('external').map((n) => n.id))
    const fileNodes = this.store.getNodes('file').filter(isFileNode)
    const fileNodeById = new Map(fileNodes.map((n) => [n.id, n]))
    this.indexedFilePaths = new Set(fileNodes.map((n) => n.path.replace(/\\/g, '/')))
    const nodesToUpsert: any[] = []
    const edgesToUpsert: any[] = []

    for (const relPath of toProcess) {
      const fullPath = path.join(this.root, relPath)
      if (!fs.existsSync(fullPath)) continue

      const normRel = relPath.replace(/\\/g, '/')
      const cachedContent = fs.readFileSync(fullPath, 'utf-8')

      // TypeScript / JavaScript
      if (/\.(ts|tsx|js|jsx|mjs|cjs)$/.test(normRel)) {
        try {
          const parsed = await parseTypescriptFile(fullPath)
          if (parsed) {
            const fileNode = fileNodeById.get(`file:${relPath}`)
            if (fileNode) {
              fileNode.imports = parsed.imports.map((imp) => imp.source)
              fileNode.exports = parsed.exports.map((exp) => ({
                name: exp.exportedName,
                kind: 'variable',
                signature: exp.exportedName,
                source: 'parsed' as const,
              }))
              nodesToUpsert.push(fileNode)
            }

            // Upsert symbols
            for (const sym of parsed.symbols) {
              if (sym.kind === 'import' || sym.kind === 'export') continue
              const symbolNode: SymbolNode = {
                kind: 'symbol',
                id: `symbol:${relPath}#${sym.name}`,
                name: sym.name,
                symbolKind: sym.kind as SymbolNode['symbolKind'],
                signature: sym.signature,
                file: relPath,
                startLine: sym.startLine,
                endLine: sym.endLine,
                source: 'parsed',
              }
              nodesToUpsert.push(symbolNode)
            }

            // Upsert imports & external dependencies
            for (const imp of parsed.imports) {
              const targetPath = this.resolveImport(imp.source, relPath)
              if (targetPath) {
                edgesToUpsert.push({
                  from: `file:${relPath}`,
                  to: `file:${targetPath}`,
                  kind: 'imports',
                  source: 'parsed',
                  resolved: true,
                })
              } else if (!imp.source.startsWith('.')) {
                const pkgName = this.extractPackageName(imp.source)
                const extId = `external:${pkgName}`
                if (knownExternalIds.has(extId)) {
                  edgesToUpsert.push({
                    from: `file:${relPath}`,
                    to: extId,
                    kind: 'depends_on',
                    source: 'parsed',
                    resolved: true,
                  })
                }
              }
            }

            // Upsert calls
            if (parsed.calls) {
              for (const call of parsed.calls) {
                edgesToUpsert.push({
                  from: `file:${relPath}`,
                  to: `symbol:${call.callee}`,
                  kind: 'calls',
                  source: 'parsed',
                  resolved: false,
                })
              }
            }
          }

          // Extract API routes
          const routes = await extractRoutes(fullPath)
          for (const route of routes) {
            const routeId = `route:${route.method}:${route.path}`
            const routeNode: RouteNode = {
              kind: 'route',
              id: routeId,
              method: route.method,
              path: route.path,
              handler: route.handler,
              auth: route.auth,
              source: 'parsed',
            }
            nodesToUpsert.push(routeNode)
            edgesToUpsert.push({
              from: `file:${relPath}`,
              to: routeId,
              kind: 'exposes',
              source: 'parsed',
              resolved: true,
            })
          }

          // Extract database models
          const models = await extractModels(fullPath)
          for (const model of models) {
            const dsId = `datastore:${model.name}`
            const dsNode: DatastoreNode = {
              kind: 'datastore',
              id: dsId,
              name: model.name,
              datastoreKind: 'table',
              schemaReference: relPath,
              source: 'parsed',
            }
            nodesToUpsert.push(dsNode)
            edgesToUpsert.push({
              from: `file:${relPath}`,
              to: dsId,
              kind: 'writes',
              source: 'parsed',
              resolved: true,
            })
          }

          // Extract env var configs
          const envVars = await extractEnvVars(fullPath)
          for (const env of envVars) {
            const cfgId = `config:${env.name}`
            const cfgNode: ConfigNode = {
              kind: 'config',
              id: cfgId,
              name: env.name,
              parsedDefault: '',
              sourceFile: relPath,
              source: 'parsed',
            }
            nodesToUpsert.push(cfgNode)
            edgesToUpsert.push({
              from: `file:${relPath}`,
              to: cfgId,
              kind: 'reads_config',
              source: 'parsed',
              resolved: true,
            })
          }

          // Extract logic flows
          const flows = await extractLogicFlows(fullPath)
          for (const flow of flows) {
            const flowId = `flow:${relPath}:${flow.name}`
            this.extractedFlowDetails.set(flowId, {
              file: relPath,
              line: flow.line,
              steps: flow.steps,
            })
            const flowNode: FlowNode = {
              kind: 'flow',
              id: flowId,
              name: flow.name,
              trigger: flow.trigger,
              steps: flow.steps.map((s) => s.label),
              description: `Extracted flow from ${flow.name} at line ${flow.line}`,
              file: relPath,
              line: flow.line,
              detailedSteps: flow.steps,
              source: 'parsed',
            }
            nodesToUpsert.push(flowNode)
            edgesToUpsert.push({
              from: `file:${relPath}`,
              to: flowId,
              kind: 'realizes',
              source: 'parsed',
              resolved: true,
            })
          }

          // Extract auth signals
          const authSignals = await extractAuthSignals(fullPath)
          if (authSignals.length > 0) {
            this.foundIn(relPath).auth.push(...authSignals)
          }

          // Extract UI components & triggers
          if (/\.(tsx|jsx)$/.test(normRel)) {
            const uiComponents = await extractUIElements(fullPath)
            if (uiComponents.length > 0) {
              this.foundIn(relPath).ui.push(...uiComponents)
            }
          }
        } catch (err) {
          errors.push(`Parse failed for ${relPath}: ${err instanceof Error ? err.message : String(err)}`)
        }
      }

      // Python
      else if (normRel.endsWith('.py')) {
        try {
          const parsedPy = await parsePythonFile(fullPath)
          if (parsedPy) {
            const fileNode = fileNodeById.get(`file:${relPath}`)
            if (fileNode) {
              fileNode.imports = parsedPy.imports.map((imp) => imp.source)
              fileNode.exports = parsedPy.exports.map((exp) => ({
                name: exp.exportedName,
                kind: 'variable',
                signature: exp.exportedName,
                source: 'parsed' as const,
              }))
              nodesToUpsert.push(fileNode)
            }

            // Symbols
            nodesToUpsert.push(...codeSymbols(normRel, fs.readFileSync(fullPath, 'utf-8')))

            // Routes
            for (const route of parsedPy.routes) {
              const routeId = `route:${route.method}:${route.path}`
              const routeNode: RouteNode = {
                kind: 'route',
                id: routeId,
                method: route.method,
                path: route.path,
                handler: route.handler,
                auth: route.auth,
                source: 'parsed',
              }
              nodesToUpsert.push(routeNode)
              edgesToUpsert.push({
                from: `file:${relPath}`,
                to: routeId,
                kind: 'exposes',
                source: 'parsed',
                resolved: true,
              })
            }

            // Models
            for (const model of parsedPy.models) {
              const dsId = `datastore:${model.name}`
              const dsNode: DatastoreNode = {
                kind: 'datastore',
                id: dsId,
                name: model.name,
                datastoreKind: 'table',
                schemaReference: relPath,
                source: 'parsed',
              }
              nodesToUpsert.push(dsNode)
              edgesToUpsert.push({
                from: `file:${relPath}`,
                to: dsId,
                kind: 'writes',
                source: 'parsed',
                resolved: true,
              })
            }

            // Imports & external dependencies (mirror TS behavior for Python)
            for (const imp of parsedPy.imports) {
              const targetPath = this.resolveImport(imp.source, relPath)
              if (targetPath) {
                edgesToUpsert.push({
                  from: `file:${relPath}`,
                  to: `file:${targetPath}`,
                  kind: 'imports',
                  source: 'parsed',
                  resolved: true,
                })
              } else if (imp.source && !imp.source.startsWith('.')) {
                const pkgName = this.extractPackageName(imp.source)
                const extId = `external:${pkgName}`
                if (knownExternalIds.has(extId)) {
                  edgesToUpsert.push({
                    from: `file:${relPath}`,
                    to: extId,
                    kind: 'depends_on',
                    source: 'parsed',
                    resolved: true,
                  })
                }
              }
            }

          }
        } catch (err) {
          errors.push(`Python parse failed for ${relPath}: ${err instanceof Error ? err.message : String(err)}`)
        }
      }

      // Prisma schema
      else if (normRel.endsWith('.prisma')) {
        try {
          const models = await extractModels(fullPath)
          for (const model of models) {
            const dsId = `datastore:${model.name}`
            const dsNode: DatastoreNode = {
              kind: 'datastore',
              id: dsId,
              name: model.name,
              datastoreKind: 'table',
              schemaReference: relPath,
              source: 'parsed',
            }
            nodesToUpsert.push(dsNode)
            edgesToUpsert.push({
              from: `file:${relPath}`,
              to: dsId,
              kind: 'writes',
              source: 'parsed',
              resolved: true,
            })
          }
        } catch (err) {
          errors.push(`Prisma model extract failed for ${relPath}: ${err instanceof Error ? err.message : String(err)}`)
        }
      }

      // Env files
      else if (normRel.endsWith('.env') || normRel.endsWith('.env.example') || normRel.includes('.env.')) {
        try {
          const envVars = await extractEnvVars(fullPath)
          for (const env of envVars) {
            const cfgId = `config:${env.name}`
            const cfgNode: ConfigNode = {
              kind: 'config',
              id: cfgId,
              name: env.name,
              parsedDefault: '',
              sourceFile: relPath,
              source: 'parsed',
            }
            nodesToUpsert.push(cfgNode)
          }
        } catch (err) {
          errors.push(`Env parse failed for ${relPath}: ${err instanceof Error ? err.message : String(err)}`)
        }
      }

      // v1.2 Full-Stack Adapter Engine Extraction
      try {
        const ext = path.extname(relPath).toLowerCase()
        const fileDesc: FileDescriptor = {
          filePath: relPath,
          extension: ext,
          size: cachedContent.length,
          content: cachedContent,
        }
        const adapterResult = await this.adapterRegistry.extract(fileDesc, {
          projectRoot: this.root,
          store: this.store,
        })
        nodesToUpsert.push(...adapterResult.nodes)
        edgesToUpsert.push(...adapterResult.edges)

        // Merge adapter-provided file imports/exports, auth signals, and mobile/UI components uniformly
        const fileNode = fileNodeById.get(`file:${relPath}`)
        if (fileNode) {
          let fileUpdated = false
          if (adapterResult.fileImports && adapterResult.fileImports.length > 0 && fileNode.imports.length === 0) {
            fileNode.imports = adapterResult.fileImports
            fileUpdated = true
            for (const impSrc of adapterResult.fileImports) {
              const resolvedTargets = this.resolveImportTargets(impSrc, relPath)
              if (resolvedTargets.length > 0) {
                for (const targetRel of resolvedTargets) {
                  edgesToUpsert.push({
                    from: `file:${relPath}`,
                    to: `file:${targetRel}`,
                    kind: 'imports',
                    source: 'parsed',
                    resolved: true,
                  })
                }
              } else {
                const pkgName = this.extractPackageName(impSrc)
                const extId = `external:${pkgName}`
                if (knownExternalIds.has(extId)) {
                  edgesToUpsert.push({
                    from: `file:${relPath}`,
                    to: extId,
                    kind: 'depends_on',
                    source: 'parsed',
                    resolved: true,
                  })
                }
              }
            }
          }
          if (adapterResult.fileExports && adapterResult.fileExports.length > 0 && fileNode.exports.length === 0) {
            fileNode.exports = adapterResult.fileExports.map((e) => ({
              name: e.name,
              kind: e.kind,
              signature: e.signature,
              source: 'parsed' as const,
            }))
            fileUpdated = true
          }
          if (fileUpdated) nodesToUpsert.push(fileNode)
        }
        if (adapterResult.authSignals && adapterResult.authSignals.length > 0) {
          this.foundIn(relPath).auth.push(...(adapterResult.authSignals as AuthSignal[]))
        }
        if (adapterResult.uiComponents && adapterResult.uiComponents.length > 0) {
          this.foundIn(relPath).ui.push(...adapterResult.uiComponents)
        }
      } catch (err) {
        errors.push(`Adapter extraction failed for ${relPath}: ${err instanceof Error ? err.message : String(err)}`)
      }

      processed++
    }

    if (nodesToUpsert.length > 0) {
      const dedupedNodes = [...new Map(nodesToUpsert.map((n) => [n.id, n])).values()]
      this.store.upsertNodes(dedupedNodes)
      for (const n of dedupedNodes) {
        this.changedNodeIds.set(n.id, { action: 'added', kind: n.kind })
      }
    }
    if (edgesToUpsert.length > 0) {
      this.store.upsertEdges(edgesToUpsert)
      for (const e of edgesToUpsert) {
        this.changedEdgeRecords.set(`${e.from}->${e.to}->${e.kind}`, { action: 'added', kind: e.kind })
      }
    }

    return {
      stage: 'parse',
      processed,
      changed: processed,
      errors,
    }
  }

  private normalizeRouteSignature(routePath: string): string {
    return routePath
      .replace(/\[([^\]]+)\]/g, ':$1')
      .replace(/\{([^}]+)\}/g, ':$1')
      .replace(/:([A-Za-z0-9_]+)/g, ':param')
      .replace(/\/+$/, '') || '/'
  }

  private resolveCrossLayerLinks(): number {
    const allNodes = this.store.getNodes()
    const allEdges = this.store.getEdges()

    // 1. Build route and datastore lookup tables
    const routeIdsBySig = new Map<string, string[]>()
    const datastoreByLowerName = new Map<string, string>()

    // A route that is only called, and no longer in any file, is gone
    const presentRoutes = new Set(allEdges.filter((edge) => edge.kind !== 'invokes').map((edge) => edge.to))

    for (const n of allNodes) {
      if (n.kind === 'route') {
        if (n.source !== 'declared' && !presentRoutes.has(n.id)) continue
        const sig = this.normalizeRouteSignature((n as any).path || '/')
        const list = routeIdsBySig.get(sig) ?? []
        list.push(n.id)
        routeIdsBySig.set(sig, list)
      } else if (n.kind === 'datastore' || n.kind === 'table') {
        const name = String((n as any).name || '').toLowerCase()
        if (name && !datastoreByLowerName.has(name)) {
          datastoreByLowerName.set(name, n.id)
        }
        const aliasName = String((n as any).database || '').toLowerCase()
        if (aliasName && !datastoreByLowerName.has(aliasName)) {
          datastoreByLowerName.set(aliasName, n.id)
        }
      }
    }

    // Build outgoing file import targets for scoped callee resolution
    const importsByFile = new Map<string, string[]>()
    for (const edge of allEdges) {
      if (edge.kind === 'imports' && edge.from.startsWith('file:') && edge.to.startsWith('file:')) {
        const fromRel = edge.from.slice(5)
        const toRel = edge.to.slice(5)
        const list = importsByFile.get(fromRel) ?? []
        list.push(toRel)
        importsByFile.set(fromRel, list)
      }
    }

    // Populate FileNode.writes for direct writes edges (schema/ORM files) BEFORE propagating reads
    const writesByFile = new Map<string, string[]>()
    const existingEdgeKeys = new Set(allEdges.map((e) => `${e.from}\0${e.to}\0${e.kind}`))
    const fileNodesById = new Map(allNodes.filter(isFileNode).map((f) => [f.id, f]))

    for (const edge of allEdges) {
      if (edge.kind === 'writes' && edge.from.startsWith('file:')) {
        const list = writesByFile.get(edge.from) ?? []
        if (!list.includes(edge.to)) list.push(edge.to)
        writesByFile.set(edge.from, list)
      }
    }
    const writeFileUpdates: FileNode[] = []
    for (const [fileId, targets] of writesByFile) {
      const fNode = fileNodesById.get(fileId)
      if (fNode && JSON.stringify(fNode.writes) !== JSON.stringify(targets)) {
        fNode.writes = targets
        writeFileUpdates.push(fNode)
      }
    }
    if (writeFileUpdates.length > 0) {
      this.store.upsertNodes(writeFileUpdates)
    }

    // Connect exported symbols & infer datastore access edges for files importing schema files
    const edgesToUpsert: any[] = []
    const edgesToDelete: { from: string; to: string; kind: any }[] = []

    for (const n of allNodes) {
      if (!isFileNode(n)) continue
      const importedFiles = importsByFile.get(n.path) ?? []
      for (const impFile of importedFiles) {
        const impNode = fileNodesById.get(`file:${impFile}`)
        const writtenTargets =
          impNode && impNode.writes.length > 0
            ? impNode.writes
            : (writesByFile.get(`file:${impFile}`) ?? [])
        for (const dsTarget of writtenTargets) {
          const dsId = dsTarget.startsWith('datastore:') || dsTarget.startsWith('table:')
            ? dsTarget
            : datastoreByLowerName.get(dsTarget.toLowerCase())
          if (dsId && !existingEdgeKeys.has(`${n.id}\0${dsId}\0reads`)) {
            existingEdgeKeys.add(`${n.id}\0${dsId}\0reads`)
            edgesToUpsert.push({
              from: n.id,
              to: dsId,
              kind: 'reads',
              source: 'inferred',
              confidence: 0.85,
              evidence: [{ file: n.path, lineStart: 1, lineEnd: 1 }],
              resolved: true,
            })
          }
        }
      }
    }

    let resolvedCount = this.relink('invokes', 'route:', (written) => {
      const rest = written.slice('route:'.length)
      const colonIdx = rest.indexOf(':')
      const reqMethod = colonIdx > 0 ? rest.slice(0, colonIdx) : 'ANY'
      const rawPath = colonIdx > 0 ? rest.slice(colonIdx + 1) : rest
      const matches = routeIdsBySig.get(this.normalizeRouteSignature(rawPath)) ?? []
      return reqMethod === 'ANY' ? matches : matches.filter((id) => id.startsWith(`route:${reqMethod}:`))
    })
    for (const edge of allEdges) {
      if (edge.resolved) continue

      // Resolve placeholder table:<EntityName> reads edges (Spring Data JPA / Room DAO -> @Table name)
      if (edge.kind === 'reads' && edge.to.startsWith('table:')) {
        const targetKey = edge.to.slice('table:'.length).toLowerCase()
        const resolvedTableId = datastoreByLowerName.get(targetKey)
        if (resolvedTableId && resolvedTableId !== edge.to) {
          edgesToDelete.push({ from: edge.from, to: edge.to, kind: edge.kind })
          edgesToUpsert.push({ ...edge, to: resolvedTableId, resolved: true })
          resolvedCount++
          continue
        }
      }
    }

    if (edgesToDelete.length > 0) this.store.deleteEdges(edgesToDelete)
    if (edgesToUpsert.length > 0) this.store.upsertEdges(edgesToUpsert)
    return resolvedCount
  }

  /**
   * Works out again where every link of a kind leads, from what the code says. The files on the
   * other end may have changed since the link was made, even when the file it starts in did not.
   */
  private relink(kind: Edge['kind'], prefix: string, findTargets: (written: string, from: string) => string[]): number {
    const key = (edge: Edge) => `${edge.from}->${edge.to}->${edge.kind}`
    const present = new Map<string, Edge>()
    const wanted = new Map<string, Edge>()
    const exact = new Set<string>()
    let found = 0
    const edges = this.store.getEdges(kind)
    for (const edge of edges) if (edge.resolved && !edge.written) exact.add(key(edge))
    for (const edge of edges) {
      if (!edge.to.startsWith(prefix) || exact.has(key(edge))) continue
      present.set(key(edge), edge)
      const { written = edge.to, ...rest } = edge
      const targets = findTargets(written, edge.from)
      if (targets.length > 0) found++
      for (const to of targets) {
        const id = key({ ...rest, to })
        if (!exact.has(id)) wanted.set(id, { ...rest, to, resolved: true, written })
      }
      if (targets.length === 0) wanted.set(key({ ...rest, to: written }), { ...rest, to: written, resolved: false })
    }

    const removed = [...present].filter(([id]) => !wanted.has(id)).map(([, edge]) => edge)
    const changed = [...wanted].filter(([id, edge]) => {
      const old = present.get(id)
      return !old || old.resolved !== edge.resolved || old.written !== edge.written
    })
    if (removed.length > 0) this.store.deleteEdges(removed)
    if (changed.length > 0) this.store.upsertEdges(changed.map(([, edge]) => edge))
    for (const edge of removed) this.changedEdgeRecords.set(key(edge), { action: 'removed', kind })
    for (const [id] of changed) {
      if (!present.has(id)) this.changedEdgeRecords.set(id, { action: 'added', kind })
    }
    return found
  }

  /** Links files to the functions they call, and components and pages to the components they show. */
  private linkNames(): number {
    const components = new Map<string, string[]>()
    const symbols = new Map<string, string[]>()
    const pageFiles = new Map<string, string>()
    const addName = (names: Map<string, string[]>, name: string, id: string) => {
      const ids = names.get(name)
      if (ids) ids.push(id)
      else names.set(name, [id])
    }
    for (const node of this.store.getNodes()) {
      if (node.kind === 'component') addName(components, node.name, node.id)
      if (node.kind === 'symbol') addName(symbols, node.name, node.id)
      if (node.kind === 'page') pageFiles.set(node.id, node.file)
    }

    const fileOf = (id: string) => pageFiles.get(id) ?? id.slice(id.indexOf(':') + 1).split('#')[0]
    const linkedFrom = (edges: Edge[], targetOf: (id: string) => string) => {
      const byFile = new Map<string, Set<string>>()
      for (const edge of edges) {
        const file = fileOf(edge.from)
        const targets = byFile.get(file)
        if (targets) targets.add(targetOf(edge.to))
        else byFile.set(file, new Set([targetOf(edge.to)]))
      }
      return byFile
    }
    const used = linkedFrom(this.store.getEdges().filter(isUsageEdge), (id) => id.replace('symbol:', ''))
    const imported = linkedFrom(this.store.getEdges('imports'), fileOf)
    const isCode = (file: string) => USAGE_FILE.test(file)
    const packageOf = (file: string) => /^packages\/[^/]+\//.exec(file)?.[0] ?? ''

    /** The one that is meant, out of everything with this name. */
    const pick = (ids: string[], file: string, inFile: boolean, guess: (id: string) => boolean): string[] => {
      const own = inFile && ids.find((id) => fileOf(id) === file)
      if (own) return [own]
      const exact = ids.find((id) => used.get(file)?.has(id.slice(id.indexOf(':') + 1)))
      if (exact) return [exact]
      // What JavaScript files use from each other is known exactly, so there is nothing to guess
      const possible = isCode(file) ? ids.filter((id) => !isCode(fileOf(id))) : ids
      const near = possible.find((id) => imported.get(file)?.has(fileOf(id)))
      if (near) return [near]
      const others = possible.filter(guess)
      return others.length === 1 ? others : []
    }

    const calls = this.relink('calls', 'symbol:', (written, from) => {
      const callee = written.slice('symbol:'.length)
      if (callee.includes('#')) return []
      const dotted = callee.includes('.')
      const file = fileOf(from)
      const inReach = (id: string) => ['', packageOf(file)].includes(packageOf(fileOf(id)))
      return pick(symbols.get(callee.split('.').pop()!) ?? [], file, !dotted, (id) => !dotted && inReach(id))
    })
    const shown = this.relink('renders', 'component:', (written, from) =>
      pick(components.get(written.slice('component:'.length)) ?? [], fileOf(from), true, () => true)
    )
    return calls + shown
  }

  /** Links functions to the functions they use. */
  private linkUsages(files: FileNode[]): void {
    this.indexedFilePaths = new Set(files.map((file) => file.path.replace(/\\/g, '/')))
    const linker = new UsageLinker(
      this.root,
      this.store,
      (source, fromFile) => this.resolveImport(source, fromFile),
      (source, fromFile) => this.resolveImportTargets(source, fromFile)
    )
    const { added, removed } = linker.link()

    // Links kept from an earlier run can point to a function that has since moved or gone
    const symbolIds = new Set(this.store.getNodes('symbol').map((symbol) => symbol.id))
    const stale = this.store
      .getEdges('calls')
      .filter((edge) => edge.resolved && !edge.written && edge.to.startsWith('symbol:') && edge.to.includes('#') && !symbolIds.has(edge.to))
    this.store.deleteEdges(stale)
    removed.push(...stale)

    for (const [edges, action] of [[added, 'added'], [removed, 'removed']] as const) {
      for (const edge of edges) {
        this.changedEdgeRecords.set(`${edge.from}->${edge.to}->${edge.kind}`, { action, kind: edge.kind })
      }
    }
  }

  private async stageLink(): Promise<StageResult> {
    let resolvedCrossLinks = this.resolveCrossLayerLinks()
    const files = this.store.getNodes('file')
    this.linkUsages(files.filter(isFileNode))
    resolvedCrossLinks += this.linkNames()
    fileWords(this.root).refresh(files.filter(isFileNode))

    // 1. Build reverse dependency graph (importedBy)
    const importedByMap = new Map<string, string[]>()
    const edges = this.store.getEdges('imports')
    for (const edge of edges) {
      const importers = importedByMap.get(edge.to) ?? []
      if (!importers.includes(edge.from)) {
        importers.push(edge.from)
      }
      importedByMap.set(edge.to, importers)
    }

    // 2. Update importedBy and calculate cascade changeRisk in a single batch
    const linkedFileUpdates: FileNode[] = []
    for (const file of files) {
      if (!isFileNode(file)) continue
      const importers = importedByMap.get(file.id) ?? []
      let changed = false

      if (JSON.stringify(file.importedBy) !== JSON.stringify(importers)) {
        file.importedBy = importers
        changed = true
      }

      // Recompute change risk based on fan-in and dependents
      const fanIn = importers.length
      const calculatedRisk = fanIn >= 4 ? 'HIGH' : fanIn >= 2 ? 'MEDIUM' : 'LOW'
      if (file.changeRisk !== calculatedRisk) {
        file.changeRisk = calculatedRisk
        changed = true
      }

      if (changed) {
        linkedFileUpdates.push(file)
      }
    }
    if (linkedFileUpdates.length > 0) {
      this.store.upsertNodes(linkedFileUpdates)
    }

    const cycles = this.detectImportCycles()

    return {
      stage: 'link',
      processed: files.length,
      changed: edges.length + resolvedCrossLinks,
      errors: cycles.map((c) => `Import cycle: ${c.join(' -> ')}`),
    }
  }

  private async stageEnrich(): Promise<StageResult> {
    const files = this.store.getNodes('file')
    let processed = 0
    let changed = 0
    const errors: string[] = []
    const enrichedBatch: any[] = []

    const enricher = new Enricher(this.store, this.options.llmConfig)

    for (const file of files) {
      if (!isFileNode(file)) continue
      processed++

      try {
        const enriched = await enricher.enrichFile(file, this.options.noLlm)
        enrichedBatch.push(enriched)
        changed++
      } catch (err) {
        errors.push(`Enrichment failed for ${file.path}: ${err instanceof Error ? err.message : String(err)}`)
      }
    }

    // Synthesize high-level flows and use cases
    try {
      const synthesized = await enricher.synthesizeFlowsAndUseCases(false)
      enrichedBatch.push(...synthesized.flows, ...synthesized.usecases)
    } catch (err) {
      errors.push(`Flow/usecase synthesis failed: ${err instanceof Error ? err.message : String(err)}`)
    }

    if (enrichedBatch.length > 0) {
      const dedupedEnriched = [...new Map(enrichedBatch.map((n) => [n.id, n])).values()]
      this.store.upsertNodes(dedupedEnriched)
    }

    return {
      stage: 'enrich',
      processed,
      changed,
      errors,
    }
  }

  private async stageValidateAndCommit(): Promise<StageResult> {
    const errors: string[] = []
    let validated = 0

    // Prune orphaned derived nodes whose owning file edges were removed
    this.pruneOrphanedDerivedNodes()

    const nodes = this.store.getNodes()
    const nodeIds = new Set(nodes.map((n) => n.id))
    const edges = this.store.getEdges()

    for (const edge of edges) {
      // Loose validation for unresolved calls/renders/invokes
      if (!edge.resolved && (edge.kind === 'calls' || edge.kind === 'renders' || edge.kind === 'invokes')) {
        validated++
        continue
      }
      if (!nodeIds.has(edge.from)) {
        errors.push(`Dangling edge: from ${edge.from} does not exist`)
      }
      if (!nodeIds.has(edge.to)) {
        errors.push(`Dangling edge: to ${edge.to} does not exist`)
      }
      validated++
    }

    // Reconcile purged-then-reemitted IDs so surviving nodes/edges never log false removals
    const finalNodeById = new Map(nodes.map((n) => [n.id, n]))
    const finalEdgeByKey = new Map(edges.map((e) => [`${e.from}->${e.to}->${e.kind}`, e]))

    for (const [nodeId, meta] of [...this.changedNodeIds.entries()]) {
      if (meta.action === 'removed' && finalNodeById.has(nodeId)) {
        if (this.preRunNodeIds.has(nodeId)) {
          this.changedNodeIds.set(nodeId, { action: 'modified', kind: meta.kind })
        } else {
          this.changedNodeIds.delete(nodeId)
        }
      }
    }
    for (const n of nodes) {
      if (!this.preRunNodeIds.has(n.id) && !this.changedNodeIds.has(n.id)) {
        this.changedNodeIds.set(n.id, { action: 'added', kind: n.kind })
      }
    }

    for (const [edgeKey, meta] of [...this.changedEdgeRecords.entries()]) {
      if (meta.action === 'removed' && finalEdgeByKey.has(edgeKey)) {
        this.changedEdgeRecords.delete(edgeKey)
      }
    }
    for (const e of edges) {
      const edgeKey = `${e.from}->${e.to}->${e.kind}`
      if (!this.preRunEdgeKeys.has(edgeKey) && !this.changedEdgeRecords.has(edgeKey)) {
        this.changedEdgeRecords.set(edgeKey, { action: 'added', kind: e.kind })
      }
    }

    // Synchronize canonical JsonlStore projection into SQLite DB
    try {
      this.syncToSqlite(nodes, edges)
    } catch (err) {
      // The map itself is saved. The database is a copy of it that the next run writes again
      const reason = err instanceof Error ? err.message : String(err)
      errors.push(`Database update failed: ${reason}`)
      console.error(`[esc] The database could not be updated: ${reason}. Run \`esc rebuild\` to write it again.`)
    }

    const changedTotal = this.changedNodeIds.size + this.changedEdgeRecords.size
    const revisionId = `rev-${Date.now().toString(36)}`
    if (!this.options.skipRevisionAppend) {
      const gitCommit = this.getGitCommit()
      this.store.appendRevision({
        id: revisionId,
        gitCommit,
        timestamp: new Date().toISOString(),
        changedNodeCount: changedTotal,
      })
    }

    const changeRevId = this.options.skipRevisionAppend
      ? `rev-${(this.store.getRevisions().length + 1)}`
      : revisionId

    const changesToAppend: Array<{ revisionId: string; nodeId: string; action: 'added' | 'modified' | 'removed'; kind: any }> = []
    for (const [nodeId, meta] of this.changedNodeIds) {
      changesToAppend.push({
        revisionId: changeRevId,
        nodeId,
        action: meta.action,
        kind: meta.kind,
      })
    }
    for (const [edgeId, meta] of this.changedEdgeRecords) {
      changesToAppend.push({
        revisionId: changeRevId,
        nodeId: edgeId,
        action: meta.action,
        kind: meta.kind,
      })
    }
    if (changesToAppend.length > 0) {
      this.store.appendChanges(changesToAppend)
    }

    return {
      stage: 'validate',
      processed: validated,
      changed: changedTotal,
      errors,
    }
  }

  private purgeFilesBatch(relPaths: string[], includeIncoming: boolean): void {
    if (relPaths.length === 0) return
    const relSet = new Set(relPaths)
    const fileNodeIdSet = new Set<string>()
    for (const relPath of relPaths) {
      this.foundInFile.delete(relPath)
      fileNodeIdSet.add(`file:${relPath}`)
    }

    const ownedNodeIds: string[] = []
    for (const n of this.store.getNodes()) {
      if (n.kind === 'symbol' && relSet.has((n as SymbolNode).file)) {
        ownedNodeIds.push(n.id)
      } else if (n.kind === 'flow') {
        const rel = n.id.startsWith('flow:') ? n.id.slice(5).split(':')[0] : ''
        if (relSet.has(rel)) ownedNodeIds.push(n.id)
      } else if (n.kind === 'component') {
        const compFile = (n as any).file || (n.id.startsWith('component:') ? n.id.slice(10).split('#')[0] : '')
        if (relSet.has(compFile)) ownedNodeIds.push(n.id)
      } else if (n.kind === 'page' || n.kind === 'pipeline' || n.kind === 'container_image') {
        const pf = (n as any).file || (n as any).dockerfile || (n.id.startsWith('pipeline:') ? n.id.slice(9).split('#')[0] : '')
        if (relSet.has(pf)) ownedNodeIds.push(n.id)
      }
    }

    if (ownedNodeIds.length > 0) {
      this.store.deleteNodes(ownedNodeIds)
      for (const id of ownedNodeIds) {
        this.changedNodeIds.set(id, { action: 'removed', kind: id.split(':')[0] })
      }
    }

    const ownedSet = new Set([...fileNodeIdSet, ...ownedNodeIds])
    const edgesToRemove = this.store
      .getEdges()
      // Links worked out from the code of another file stay, and are worked out again
      .filter((e) => ownedSet.has(e.from) || (includeIncoming && ownedSet.has(e.to) && !e.written))
    if (edgesToRemove.length > 0) {
      this.store.deleteEdges(edgesToRemove.map((e) => ({ from: e.from, to: e.to, kind: e.kind })))
      for (const e of edgesToRemove) {
        this.changedEdgeRecords.set(`${e.from}->${e.to}->${e.kind}`, { action: 'removed', kind: e.kind })
      }
    }
  }

  private pruneOrphanedDerivedNodes(): void {
    const allNodes = this.store.getNodes()
    const existingFileIds = new Set(allNodes.filter((n) => n.kind === 'file').map((n) => n.id))
    let edges = this.store.getEdges()

    // Sweep stale edges referencing file:* / flow:<file>:* nodes no longer present in the file set
    const staleFileEdges = edges.filter((e) => {
      if (e.from.startsWith('file:') && !existingFileIds.has(e.from)) return true
      if (e.to.startsWith('file:') && !existingFileIds.has(e.to)) return true
      if (e.to.startsWith('flow:') && e.to.slice(5).includes(':')) {
        const flowFile = e.to.slice(5).split(':')[0]
        if (flowFile && !existingFileIds.has(`file:${flowFile}`)) return true
      }
      return false
    })
    if (staleFileEdges.length > 0) {
      this.store.deleteEdges(staleFileEdges.map((e) => ({ from: e.from, to: e.to, kind: e.kind })))
      for (const e of staleFileEdges) {
        this.changedEdgeRecords.set(`${e.from}->${e.to}->${e.kind}`, { action: 'removed', kind: e.kind })
      }
      edges = this.store.getEdges()
    }

    const referencedTargets = new Set(edges.map((e) => e.to))
    const orphanIds: string[] = []
    const derivedKinds = new Set(['route', 'datastore', 'config', 'table', 'column', 'endpoint', 'workload'])

    for (const n of allNodes) {
      if (!derivedKinds.has(n.kind)) continue
      if (n.kind === 'column') {
        const tableId = `table:${(n as any).table}`
        if (!referencedTargets.has(tableId)) orphanIds.push(n.id)
      } else if (!referencedTargets.has(n.id)) {
        orphanIds.push(n.id)
      }
    }
    if (orphanIds.length > 0) {
      this.store.deleteNodes(orphanIds)
      for (const id of orphanIds) {
        this.changedNodeIds.set(id, { action: 'removed', kind: id.split(':')[0] })
      }
    }
  }

  private deterministicCoords(nodeId: string): { x: number; y: number } {
    const hash = crypto.createHash('sha256').update(nodeId).digest()
    return {
      x: (hash[0] % 80) + 10,
      y: (hash[1] % 80) + 10,
    }
  }

  private classify3DLayer(relPath: string): { layer: 'frontend' | 'api' | 'backend'; z: 0 | 1 | 2 } {
    const norm = relPath.replace(/\\/g, '/').toLowerCase()
    if (
      norm.includes('/api/') ||
      norm.startsWith('api/') ||
      norm.includes('/routes/') ||
      norm.includes('/router/') ||
      norm.includes('/controllers/') ||
      norm.includes('/controller/') ||
      norm.includes('/handlers/') ||
      norm.includes('/handler/') ||
      /(?:^|\/)(?:route|controller)\.[jt]sx?$/.test(norm) ||
      /(?:controller|handler|resource)\.(?:java|kt|go)$/.test(norm)
    ) {
      return { layer: 'api', z: 1 }
    }
    if (
      norm.includes('/app/') ||
      norm.startsWith('app/') ||
      norm.includes('/pages/') ||
      norm.includes('/screens/') ||
      norm.includes('/widgets/') ||
      norm.includes('/components/') ||
      norm.includes('/composables/') ||
      norm.includes('/ui/') ||
      norm.includes('/views/') ||
      /\.(tsx|jsx|vue|svelte|css|html)$/.test(norm) ||
      /(?:screen|widget|page|view|activity|fragment)\.(?:dart|kt|java)$/.test(norm) ||
      /\.(?:native|ios|android)\.[jt]sx?$/.test(norm)
    ) {
      return { layer: 'frontend', z: 0 }
    }
    return { layer: 'backend', z: 2 }
  }

  /** Brings the database in line with the map. */
  private syncToSqlite(nodes: any[], edges: any[]): void {
    const out = new Projection()
    const routesForMatching: Array<{ method: string; path: string }> = []
    const insertedFilePaths = new Set<string>()
    const node3DIds = new Set<string>()
    const routeFileById = new Map<string, string>()
    const modelFileById = new Map<string, string>()
    for (const edge of edges) {
      if (edge.kind === 'exposes' && edge.from.startsWith('file:')) {
        routeFileById.set(edge.to, edge.from.slice(5).replace(/\\/g, '/'))
      } else if (edge.kind === 'writes' && edge.from.startsWith('file:')) {
        modelFileById.set(edge.to, edge.from.slice(5).replace(/\\/g, '/'))
      }
    }

    // Deduplicate datastore vs table projections for the same (name, schemaFile)
    const bestModelByKey = new Map<string, { node: any; schemaFile: string; colCount: number }>()
    for (const node of nodes) {
      if (node.kind === 'datastore' || node.kind === 'table') {
        const rawSchema = String(node.schemaReference || '').replace(/\\/g, '/')
        const schemaFile = (rawSchema || modelFileById.get(node.id) || '').replace(/\\/g, '/')
        const key = `${String(node.name || '').toLowerCase()}::${schemaFile}`
        const colCount = Array.isArray(node.columns) ? node.columns.length : 0
        const prev = bestModelByKey.get(key)
        if (!prev || colCount > prev.colCount || (colCount === prev.colCount && node.kind === 'table')) {
          bestModelByKey.set(key, { node, schemaFile, colCount })
        }
      }
    }

    const insertNode3DTracked = (
      id: string,
      layer: string,
      type: string,
      label: string,
      x: number,
      y: number,
      z: number,
      file: string,
      line: number,
      metadata: Record<string, unknown>
    ) => {
      node3DIds.add(id)
      out.addNode3D(id, layer, type, label, x, y, z, file, line, metadata)
    }

    // Pass 1: Insert all File rows + File 3D nodes first
    for (const node of nodes) {
      if (node.kind === 'file') {
        const normPath = String(node.path || '').replace(/\\/g, '/')
        if (!normPath) continue
        insertedFilePaths.add(normPath)
        out.add('files', normPath, node.hash || '', node.size || 0, 'indexed')
        const contentSummary = `${normPath} ${node.purpose?.text || ''} ${(node.exports || []).map((e: any) => e.name).join(' ')}`.trim()
        out.addCard({ id: node.id, type: 'file', title: path.basename(normPath), content: contentSummary, hash: node.hash || '', confidence: 1 })
        const c = this.deterministicCoords(node.id)
        const l = this.classify3DLayer(normPath)
        insertNode3DTracked(node.id, l.layer, 'file', normPath, c.x, c.y, l.z, normPath, 0, { language: node.language })
      }
    }

    // Pass 2: Insert symbols, routes, models, configs, components, flows, decisions
    const insertedModelKeys = new Set<string>()
    for (const node of nodes) {
      if (node.kind === 'file') {
        continue
      } else if (node.kind === 'symbol') {
        const symFile = String(node.file || '').replace(/\\/g, '/')
        if (symFile && insertedFilePaths.has(symFile)) {
          out.add('symbols', symFile, node.name || '', node.symbolKind || 'function', node.signature || '', node.startLine || 0, node.endLine || 0, '')
        }
        const c = this.deterministicCoords(node.id)
        const l = this.classify3DLayer(symFile)
        insertNode3DTracked(node.id, l.layer, 'service', node.name || node.id, c.x, c.y, l.z, symFile, node.startLine || 0, { kind: node.symbolKind })
      } else if (node.kind === 'route') {
        const rawHandler = String(node.handler || '').replace(/\\/g, '/')
        const routeFile = routeFileById.get(node.id) ?? (insertedFilePaths.has(rawHandler) ? rawHandler : '')
        routesForMatching.push({ method: node.method || 'GET', path: node.path || '/' })
        if (routeFile && insertedFilePaths.has(routeFile)) {
          out.add('routes', node.method || 'GET', node.path || '/', routeFile, node.handler || 'handler', node.auth || 'unknown', 0)
        }
        out.addCard({
          id: node.id,
          type: 'route',
          title: `${node.method || 'GET'} ${node.path || '/'}`,
          content: `${node.method || 'GET'} ${node.path || '/'} ${routeFile} ${node.auth || 'unknown'}`.trim(),
          hash: routeFile || node.id,
          confidence: 0.9,
        })
        const c = this.deterministicCoords(node.id)
        insertNode3DTracked(node.id, 'api', 'route', `${node.method} ${node.path}`, c.x, c.y, 1, routeFile || rawHandler, 0, { auth: node.auth })
      } else if (node.kind === 'datastore' || node.kind === 'table') {
        const rawSchema = String(node.schemaReference || '').replace(/\\/g, '/')
        const schemaFile = (rawSchema && insertedFilePaths.has(rawSchema) ? rawSchema : modelFileById.get(node.id)) ?? ''
        const dedupeKey = `${String(node.name || '').toLowerCase()}::${schemaFile}`
        const best = bestModelByKey.get(dedupeKey)
        if (schemaFile && insertedFilePaths.has(schemaFile) && (!best || best.node.id === node.id) && !insertedModelKeys.has(dedupeKey)) {
          insertedModelKeys.add(dedupeKey)
          out.add('models', node.name || '', schemaFile, JSON.stringify([node.name]), JSON.stringify(node.columns || []), null)
        }
        out.addCard({
          id: node.id,
          type: 'model',
          title: node.name || node.id,
          content: `${node.name || ''} model table ${schemaFile}`.trim(),
          hash: schemaFile || node.id,
          confidence: 0.9,
        })
        const c = this.deterministicCoords(node.id)
        insertNode3DTracked(node.id, 'backend', 'model', node.name || node.id, c.x, c.y, 2, schemaFile || rawSchema, 0, {})
      } else if (node.kind === 'config') {
        out.add('env_vars', node.name || '', String(node.sourceFile || '').replace(/\\/g, '/'), 'code', 0)
      } else if (node.kind === 'component' || node.kind === 'page') {
        const c = this.deterministicCoords(node.id)
        insertNode3DTracked(node.id, 'frontend', node.kind, node.name || node.routePath || node.id, c.x, c.y, 0, String(node.file || '').replace(/\\/g, '/'), 0, {})
      } else if (node.kind === 'flow') {
        const detail = this.extractedFlowDetails.get(node.id)
        const derivedFile = node.id.startsWith('flow:') ? node.id.slice(5).split(':')[0] : ''
        const flowFile = String(detail?.file || node.file || derivedFile).replace(/\\/g, '/')
        const lineNum = detail?.line ?? node.line ?? 0
        const steps = detail?.steps ?? node.detailedSteps ?? (node.steps || []).map((label: string, idx: number) => ({ id: `${node.id}-s${idx}`, type: 'action', label }))
        const mermaid = ['flowchart TD', ...steps.map((s: any, idx: number) => `  N${idx}["${String(s.label || s).replace(/"/g, "'")}"]`)].join('\n')
        if (flowFile && insertedFilePaths.has(flowFile)) {
          out.add('flow_definitions', node.id, node.name, node.trigger || node.name, flowFile, lineNum, mermaid, JSON.stringify(steps))
        }
        const c = this.deterministicCoords(node.id)
        const l = flowFile ? this.classify3DLayer(flowFile) : { layer: 'backend' as const, z: 2 as const }
        insertNode3DTracked(node.id, l.layer, 'flow', `Flow: ${node.name}`, c.x, c.y, l.z, flowFile, lineNum, {})
      } else if (node.kind === 'decision') {
        const c = this.deterministicCoords(node.id)
        const linkedTarget = Array.isArray(node.linkedNodes) ? node.linkedNodes[0] : ''
        const decLayer = linkedTarget?.startsWith('route:')
          ? { layer: 'api' as const, z: 1 as const }
          : linkedTarget?.startsWith('component:') || linkedTarget?.startsWith('page:')
            ? { layer: 'frontend' as const, z: 0 as const }
            : linkedTarget?.startsWith('file:')
              ? this.classify3DLayer(linkedTarget.slice(5))
              : { layer: 'backend' as const, z: 2 as const }
        insertNode3DTracked(node.id, decLayer.layer, 'decision', node.text || node.id, c.x, c.y, decLayer.z, '', 0, { status: node.status })
      }
    }

    // Sync configured architecture rules into SQLite
    const ruleEngine = new ArchitectureRuleEngine(this.root, this.store)
    for (const r of ruleEngine.getConfiguredRules()) {
      const pattern = r.type ?? (r.from && r.forbid ? 'forbidden_import' : 'custom')
      const spec = { from: r.from, forbid: r.forbid, method: r.method, pathPattern: r.pathPattern, requireAuth: r.requireAuth }
      out.add('architecture_rules', r.id, r.id, r.severity ?? 'error', r.id, r.description ?? '', pattern, JSON.stringify(spec), JSON.stringify(r.exceptions ?? []))
    }

    // Persist auth guards
    for (const [relPath, signals] of [...this.foundInFile].map(([file, { auth }]) => [file, auth] as const)) {
      const normRel = relPath.replace(/\\/g, '/')
      for (const a of signals) {
        if (insertedFilePaths.has(normRel)) {
          out.add('auth_signals', a.type, a.name, normRel, a.line, a.authLevel)
        }
        const authNodeId = `auth:${normRel}:${a.line}`
        const c = this.deterministicCoords(authNodeId)
        insertNode3DTracked(authNodeId, 'api', 'guard', `Guard: ${a.name} (${a.authLevel})`, c.x, c.y, 1, normRel, a.line, { type: a.type, authLevel: a.authLevel })
      }
    }

    // Persist Z=0 UI elements, reactive state values, and cross-layer Z=0 -> Z=1 triggers
    for (const [relPath, comps] of [...this.foundInFile].map(([file, { ui }]) => [file, ui] as const)) {
      for (const comp of comps) {
        const cComp = this.deterministicCoords(comp.id)
        insertNode3DTracked(comp.id, 'frontend', comp.isPage ? 'page' : 'component', comp.name, cComp.x, cComp.y, 0, relPath, comp.line, { isPage: comp.isPage, routePath: comp.routePath })
        for (const el of comp.elements) {
          const cEl = this.deterministicCoords(el.id)
          insertNode3DTracked(el.id, 'frontend', 'element', `${el.tag}: ${el.label}`, cEl.x, cEl.y, 0, relPath, el.line, { tag: el.tag, label: el.label })
          out.addEdge3D(comp.id, el.id, 'renders', `renders <${el.tag}>`)
          for (const h of el.eventHandlers) {
            for (const apiCall of h.apiCalls) {
              const matched = routesForMatching.filter((r) => r.path === apiCall || r.path.endsWith(apiCall))
              for (const mr of matched) {
                const targetRouteId = `route:${mr.method}:${mr.path}`
                if (node3DIds.has(targetRouteId)) {
                  out.addEdge3D(el.id, targetRouteId, 'triggers', `onClick triggers ${mr.method} ${apiCall}`)
                }
              }
            }
          }
        }
      }
    }

    const edgeKinds3D = new Set(['invokes', 'renders', 'exposes', 'writes', 'reads', 'calls', 'imports', 'routes_to', 'explains'])
    for (const edge of edges) {
      const fromCandidate = edge.from
        .replace(/^(file|component|symbol):/, '')
        .split('#')[0]
        .replace(/\\/g, '/')
      const toRef = edge.to.replace(/^file:/, '').replace(/\\/g, '/')
      if (insertedFilePaths.has(fromCandidate)) {
        out.add('edges', fromCandidate, toRef, edge.kind, JSON.stringify(edge.evidence || []), 1)
      }
      if (edgeKinds3D.has(edge.kind) && node3DIds.has(edge.from) && node3DIds.has(edge.to)) {
        out.addEdge3D(edge.from, edge.to, edge.kind)
      }
    }

    this.db.db.transaction(() => {
      out.writeTo(this.db.db, (card) => this.db.insertCard(card.id, card.type, card.title, card.content, card.hash, card.confidence))
    })()
  }

  private foundIn(file: string): FoundInFile {
    const found = this.foundInFile.get(file) ?? { auth: [], ui: [] }
    this.foundInFile.set(file, found)
    return found
  }

  close(): void {
    this.db.close()
  }

  private detectImportCycles(): string[][] {
    const edges = this.store.getEdges('imports')
    const adj = new Map<string, string[]>()
    for (const edge of edges) {
      const targets = adj.get(edge.from) ?? []
      targets.push(edge.to)
      adj.set(edge.from, targets)
    }

    const cycles: string[][] = []
    const visited = new Set<string>()
    const recStack = new Set<string>()
    const path: string[] = []

    const dfs = (node: string): void => {
      visited.add(node)
      recStack.add(node)
      path.push(node)

      for (const neighbor of adj.get(node) ?? []) {
        if (!visited.has(neighbor)) {
          dfs(neighbor)
        } else if (recStack.has(neighbor)) {
          const cycleStart = path.indexOf(neighbor)
          cycles.push(path.slice(cycleStart))
        }
      }

      path.pop()
      recStack.delete(node)
    }

    for (const node of adj.keys()) {
      if (!visited.has(node)) {
        dfs(node)
      }
    }

    return cycles
  }

  private detectLanguage(relPath: string): string {
    const ext = path.extname(relPath).toLowerCase()
    const map: Record<string, string> = {
      '.ts': 'typescript',
      '.tsx': 'typescript',
      '.mts': 'typescript',
      '.cts': 'typescript',
      '.js': 'javascript',
      '.jsx': 'javascript',
      '.mjs': 'javascript',
      '.cjs': 'javascript',
      '.py': 'python',
      '.go': 'go',
      '.java': 'java',
      '.kt': 'kotlin',
      '.kts': 'kotlin',
      '.dart': 'dart',
      '.rb': 'ruby',
      '.php': 'php',
      '.rs': 'rust',
      '.prisma': 'prisma',
    }
    return map[ext] || 'unknown'
  }

  private extractPackageName(source: string): string {
    if (source.startsWith('@')) {
      const parts = source.split('/')
      return parts.slice(0, 2).join('/')
    }
    return source.split('/')[0]
  }

  private resolveImportTargets(source: string, fromFile: string): string[] {
    const normFrom = fromFile.replace(/\\/g, '/')

    // 1. Go package imports resolved via go.mod module path
    if (normFrom.endsWith('.go')) {
      for (const gm of this.goModules) {
        if (source === gm.modulePath || source.startsWith(`${gm.modulePath}/`)) {
          const subPkg = source.slice(gm.modulePath.length).replace(/^\//, '')
          const baseDir = gm.rootDir === '.' ? subPkg : path.posix.join(gm.rootDir, subPkg)
          const pkgPrefix = baseDir ? `${baseDir.replace(/\/$/, '')}/` : ''
          const matches: string[] = []
          for (const candidate of this.indexedFilePaths) {
            if (!candidate.endsWith('.go') || candidate.endsWith('_test.go')) continue
            if (pkgPrefix) {
              if (candidate.startsWith(pkgPrefix) && !candidate.slice(pkgPrefix.length).includes('/')) {
                matches.push(candidate)
              }
            } else if (!candidate.includes('/')) {
              matches.push(candidate)
            }
          }
          if (matches.length > 0) return matches
        }
      }
      return []
    }

    // 2. Dart package: imports resolved via pubspec.yaml package map
    if (normFrom.endsWith('.dart') && source.startsWith('package:')) {
      const rest = source.slice('package:'.length)
      const slashIdx = rest.indexOf('/')
      if (slashIdx > 0) {
        const pkgName = rest.slice(0, slashIdx)
        const subPath = rest.slice(slashIdx + 1)
        const pkgRoot = this.dartPackages.get(pkgName)
        if (pkgRoot !== undefined) {
          const libRel = pkgRoot ? `${pkgRoot}/lib/${subPath}` : `lib/${subPath}`
          const matched = this.matchFileCandidate(libRel)
          if (matched) return [matched]
        }
        const fallback = this.matchFileCandidate(`lib/${subPath}`)
        if (fallback) return [fallback]
      }
      return []
    }

    // 3. Java / Kotlin package imports (e.g. com.dialytiq.core.service.SessionService)
    if (normFrom.endsWith('.java') || normFrom.endsWith('.kt') || normFrom.endsWith('.kts')) {
      const cleanImp = source.replace(/^static\s+/, '').trim()
      if (cleanImp.endsWith('.*')) {
        const pkgDir = cleanImp.slice(0, -2).replace(/\./g, '/')
        const matches: string[] = []
        for (const candidate of this.indexedFilePaths) {
          if ((candidate.endsWith('.java') || candidate.endsWith('.kt')) && candidate.includes(`/${pkgDir}/`)) {
            const after = candidate.split(`/${pkgDir}/`)[1]
            if (after && !after.includes('/')) matches.push(candidate)
          }
        }
        return matches
      }
      const typeRel = cleanImp.replace(/\./g, '/')
      for (const ext of ['.java', '.kt', '.kts']) {
        const suffix = `/${typeRel}${ext}`
        for (const candidate of this.indexedFilePaths) {
          if (candidate === `${typeRel}${ext}` || candidate.endsWith(suffix)) {
            return [candidate]
          }
        }
      }
      return []
    }

    const single = this.resolveImport(source, fromFile)
    return single ? [single] : []
  }

  private resolveImport(source: string, fromFile: string): string | null {
    // 1. Path aliases from tsconfig.json
    for (const [alias, targets] of this.pathAliases.entries()) {
      const aliasPrefix = alias.endsWith('*') ? alias.slice(0, -1) : alias
      if (source.startsWith(aliasPrefix)) {
        const sub = source.slice(aliasPrefix.length)
        for (const target of targets) {
          const targetPrefix = target.endsWith('*') ? target.slice(0, -1) : target
          const candidateRel = path.normalize(path.join(targetPrefix, sub)).replace(/\\/g, '/')
          const matched = this.matchFileCandidate(candidateRel)
          if (matched) return matched
        }
      }
    }

    // 2. Relative imports (TS/JS and Python leading-dot imports)
    if (source.startsWith('.')) {
      const dir = path.dirname(fromFile)
      let relTarget = source
      // Handle Python leading dots such as ".models" or "..services.auth"
      if (fromFile.endsWith('.py') && !source.includes('/')) {
        const dotMatch = source.match(/^(\.+)(.*)$/)
        if (dotMatch) {
          const upLevels = dotMatch[1].length - 1
          const modPath = dotMatch[2].replace(/\./g, '/')
          const prefix = '../'.repeat(upLevels)
          relTarget = modPath ? `${prefix}${modPath}` : `${prefix}__init__`
        }
      }
      const resolved = path.resolve(this.root, dir, relTarget)
      let rel = path.relative(this.root, resolved).replace(/\\/g, '/')

      // Map internal monorepo dist bundle imports to their source ts file
      if (rel.includes('/dist/index') || rel.endsWith('/dist')) {
        const mapped = rel.replace(/\/dist(\/index(\.(mjs|js|d\.ts))?)?$/, '/src/index.ts')
        const matchedMapped = this.matchFileCandidate(mapped)
        if (matchedMapped) return matchedMapped
      }

      const matched = this.matchFileCandidate(rel)
      if (matched) return matched
      return null
    }

    // 3. Python dotted package imports inside workspace (e.g. app.services.auth)
    if (fromFile.endsWith('.py') && /^[a-zA-Z0-9_.]+$/.test(source) && source.includes('.')) {
      const matched = this.matchFileCandidate(source.replace(/\./g, '/'))
      if (matched) return matched
    }

    // 3. Internal monorepo workspace package imports (@esc/pkg)
    if (source.startsWith('@esc/')) {
      const pkg = source.replace('@esc/', '')
      const pkgCandidate = `packages/${pkg}/src/index.ts`
      const matched = this.matchFileCandidate(pkgCandidate)
      if (matched) return matched
    }

    return null
  }

  private matchFileCandidate(rel: string): string | null {
    let normalized = rel
    if (normalized.includes('/dist/index')) {
      normalized = normalized.replace(/\/dist\/index\.(mjs|js)/, '/src/index.ts')
    }

    const candidates = [
      normalized,
      `${normalized}.ts`,
      `${normalized}.tsx`,
      `${normalized}.native.tsx`,
      `${normalized}.native.ts`,
      `${normalized}.ios.tsx`,
      `${normalized}.android.tsx`,
      `${normalized}.mts`,
      `${normalized}.js`,
      `${normalized}.jsx`,
      `${normalized}.native.jsx`,
      `${normalized}.mjs`,
      `${normalized}.py`,
      `${normalized}.dart`,
      `${normalized}.java`,
      `${normalized}.kt`,
      `${normalized}.kts`,
      `${normalized}.go`,
      `${normalized}/index.ts`,
      `${normalized}/index.tsx`,
      `${normalized}/index.native.tsx`,
      `${normalized}/index.js`,
      `${normalized}/__init__.py`,
    ]
    for (const c of candidates) {
      if (this.indexedFilePaths.has(c)) {
        return c
      }
    }
    return null
  }

  private getGitCommit(): string {
    try {
      return execSync('git rev-parse HEAD', { cwd: this.root, stdio: 'pipe' }).toString().trim()
    } catch {
      return 'unknown'
    }
  }
}
