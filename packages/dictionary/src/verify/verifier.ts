import * as fs from 'fs'
import * as path from 'path'
import { JsonlStore } from '../store/jsonl'
import {
  FileNode,
  RouteNode,
  SymbolNode,
  ConfigNode,
  isFileNode,
  isRouteNode,
  isSymbolNode,
} from '../model/node-types'
import type { Edge } from '../model/edge-types'
import { fileHash } from '../core/hashing'
import { namesUsedIn } from './mentions'

export interface Violation {
  type: string
  message: string
  evidence: string
  severity: 'error' | 'warn' | 'info'
}

export class Verifier {
  private readonly projectRoot: string
  private readonly store: JsonlStore

  constructor(projectRoot: string = process.cwd(), store?: JsonlStore) {
    this.projectRoot = path.resolve(projectRoot)
    this.store = store ?? new JsonlStore(this.projectRoot)
  }

  verify(): Violation[] {
    const violations: Violation[] = []

    // 1. Dangling references / Broken Edges
    const nodes = this.store.getNodes()
    const nodeIds = new Set(nodes.map((n) => n.id))
    const edges = this.store.getEdges()

    for (const edge of edges) {
      if (!nodeIds.has(edge.from)) {
        violations.push({
          type: 'dangling-edge-source',
          message: `Edge source "${edge.from}" does not exist in graph`,
          evidence: `${edge.from} -> ${edge.to} (${edge.kind})`,
          severity: 'error',
        })
      }
      if (!nodeIds.has(edge.to) && edge.resolved) {
        violations.push({
          type: 'dangling-edge-target',
          message: `Edge target "${edge.to}" does not exist in graph`,
          evidence: `${edge.from} -> ${edge.to} (${edge.kind})`,
          severity: 'error',
        })
      }
    }

    // 2. Stale Cards (On-disk hash differs from stored hash)
    const fileNodes = this.store.getNodes<FileNode>('file')
    for (const file of fileNodes) {
      if (!isFileNode(file)) continue
      const fullPath = path.join(this.projectRoot, file.path)
      if (!fs.existsSync(fullPath)) {
        violations.push({
          type: 'missing-file-on-disk',
          message: `Indexed file "${file.path}" no longer exists on disk`,
          evidence: file.path,
          severity: 'error',
        })
      } else {
        const currentHash = fileHash(fullPath)
        if (currentHash && file.hash && currentHash !== file.hash) {
          violations.push({
            type: 'stale-card',
            message: `File card for "${file.path}" is stale (disk hash differs from graph)`,
            evidence: `${file.path} (stored: ${file.hash.slice(0, 8)}, current: ${currentHash.slice(0, 8)})`,
            severity: 'warn',
          })
        }
      }
    }

    // 3. Dead / Untracked Exports (Symbols exported but never imported or called)
    const symbols = this.store.getNodes<SymbolNode>('symbol')
    const importEdges = this.store.getEdges('imports')
    const usedIds = new Set(
      ['calls', 'depends_on', 'renders'].flatMap((kind) => this.store.getEdges(kind as Edge['kind']).map((e) => e.to))
    )
    const namesByFile = new Map<string, Set<string>>()
    const usedInOwnFile = (sym: SymbolNode): boolean => {
      let names = namesByFile.get(sym.file)
      if (!names) {
        const fullPath = path.join(this.projectRoot, sym.file)
        names = fs.existsSync(fullPath) ? namesUsedIn(sym.file, fs.readFileSync(fullPath, 'utf-8')) : new Set<string>()
        namesByFile.set(sym.file, names)
      }
      return names.has(sym.name)
    }
    const entryPoints = new Set<string>()

    const projectNodes = this.store.getNodes('project')
    if (projectNodes.length > 0 && (projectNodes[0] as any).entryPoints) {
      for (const ep of (projectNodes[0] as any).entryPoints) {
        entryPoints.add(ep)
      }
    }

    for (const sym of symbols) {
      if (!isSymbolNode(sym)) continue
      // Skip if symbol is in entry point or test/spec directory/file
      const normSymFile = sym.file.replace(/\\/g, '/')
      if (
        /(?:^|\/)(?:test|tests|__tests__|spec|specs)(?:\/|$)|\.(?:test|spec)\./i.test(normSymFile) ||
        entryPoints.has(sym.file)
      ) {
        continue
      }

      const isLinked = usedIds.has(sym.id) || usedIds.has(sym.id.replace('symbol:', 'component:'))
      // Check if file is imported
      const isFileImported = importEdges.some((e) => e.to === `file:${sym.file}`)

      if (!isLinked && !isFileImported && sym.symbolKind === 'function' && !usedInOwnFile(sym)) {
        violations.push({
          type: 'dead-export',
          message: `Function "${sym.name}" in "${sym.file}" appears to be unused or uncalled`,
          evidence: `${sym.file}:${sym.startLine} (${sym.name})`,
          severity: 'info',
        })
      }
    }

    // 4. Missing .env.example Entries
    const configs = this.store.getNodes<ConfigNode>('config')
    const envExamplePath = path.join(this.projectRoot, '.env.example')
    const envExampleContent = fs.existsSync(envExamplePath) ? fs.readFileSync(envExamplePath, 'utf-8') : ''
    const envExampleKeys = new Set(
      envExampleContent
        .split(/\r?\n/)
        .map((l) => l.trim().match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=/)?.[1])
        .filter((k): k is string => Boolean(k))
    )

    for (const config of configs) {
      if (config.kind !== 'config') continue
      if (envExampleContent && !envExampleKeys.has(config.name)) {
        violations.push({
          type: 'missing-env-example',
          message: `Environment variable "${config.name}" used in code is missing from .env.example`,
          evidence: `${config.sourceFile || 'code'}: ${config.name}`,
          severity: 'warn',
        })
      }
    }

    // 5. Untested High-Risk Routes (supports covers, validates, and tests edge kinds)
    const testEdges = [
      ...this.store.getEdges('covers'),
      ...this.store.getEdges('validates'),
      ...this.store.getEdges('tests'),
    ]
    const testedTargetIds = new Set(testEdges.map((e) => e.to))
    const routes = this.store.getNodes<RouteNode>('route')
    const exposesEdges = this.store.getEdges('exposes')

    for (const route of routes) {
      if (!isRouteNode(route)) continue
      const exposeEdge = exposesEdges.find((e) => e.to === route.id)
      if (exposeEdge) {
        const file = this.store.getNode<FileNode>(exposeEdge.from)
        if (
          file &&
          isFileNode(file) &&
          file.changeRisk === 'HIGH' &&
          !testedTargetIds.has(file.id) &&
          !testedTargetIds.has(route.id)
        ) {
          violations.push({
            type: 'untested-high-risk-route',
            message: `Route "${route.method} ${route.path}" in high-risk file "${file.path}" has no test coverage`,
            evidence: `${route.method} ${route.path}`,
            severity: 'warn',
          })
        }
      }
    }

    return violations
  }
}
