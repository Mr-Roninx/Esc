import { JsonlStore } from '../store/jsonl'
import { ViewContext, ViewResult, DetailLevel } from './types'
import { isFlowNode, isUsecaseNode, isFileNode, isRouteNode, isSymbolNode, ModuleNode, DatastoreNode, TableNode, ExternalNode, ConfigNode, OwnerNode } from '../model/node-types'

export class ViewRenderer {
  private readonly store: JsonlStore

  constructor(store: JsonlStore) {
    this.store = store
  }

  render(context: ViewContext): ViewResult {
    const result: ViewResult = {
      viewKind: context.viewKind,
      detailLevel: context.detailLevel,
      outputFormat: context.outputFormat,
      elements: [],
      edges: [],
    }

    switch (context.viewKind) {
      case 'graph':
        this.renderGraph(context, result)
        break
      case 'flow':
        this.renderFlow(context, result)
        break
      case 'dataflow':
        this.renderDataflow(context, result)
        break
      case 'structure':
        this.renderStructure(context, result)
        break
      case 'file':
        this.renderFileDetails(context, result)
        break
      case 'usecases':
        this.renderUsecases(context, result)
        break
      case 'matrix':
        this.renderDependencyMatrix(context, result)
        break
      case 'sequence':
        this.renderSequence(context, result)
        break
      case 'layers':
        this.renderLayers(context, result)
        break
      case 'routes':
        this.renderRoutes(context, result)
        break
      case 'data':
        this.renderDataModel(context, result)
        break
      case 'risk':
        this.renderRiskHeatmap(context, result)
        break
      case 'coverage':
        this.renderTestCoverage(context, result)
        break
      case 'externals':
        this.renderExternalDependencies(context, result)
        break
      case 'config':
        this.renderConfig(context, result)
        break
      case 'timeline':
        this.renderTimeline(context, result)
        break
      case 'decisions':
        this.renderDecisions(context, result)
        break
      case 'ownership':
        this.renderOwnership(context, result)
        break
    }

    this.formatOutput(context, result)
    return result
  }

  private renderGraph(context: ViewContext, result: ViewResult): void {
    const nodes = this.store.getNodes()
    const edges = this.store.getEdges()
    const detail = context.detailLevel

    // Detail Level filtering:
    // L0: High-level architectural nodes (project, module, external)
    // L1: Structural domain nodes (module, file, route, datastore, flow, usecase)
    // L2: Complete detailed AST graph (including symbol, config)
    const allowedKinds: Set<string> =
      detail === 0
        ? new Set(['project', 'module', 'external', 'datastore'])
        : detail === 1
        ? new Set(['project', 'module', 'file', 'route', 'datastore', 'external', 'flow', 'usecase'])
        : new Set(['project', 'module', 'file', 'symbol', 'route', 'datastore', 'external', 'config', 'flow', 'usecase'])

    const includedIds = new Set<string>()

    for (const node of nodes) {
      if (!allowedKinds.has(node.kind)) continue
      includedIds.add(node.id)

      result.elements.push({
        id: node.id,
        label: this.getNodeLabel(node, detail),
        kind: node.kind,
        source: node.source,
        verified: true,
        metadata: this.getNodeMetadata(node, detail),
      })
    }

    for (const edge of edges) {
      if (includedIds.has(edge.from) && includedIds.has(edge.to)) {
        result.edges.push({
          from: edge.from,
          to: edge.to,
          kind: edge.kind,
          label: edge.kind,
        })
      }
    }
  }

  private renderFlow(context: ViewContext, result: ViewResult): void {
    const flows = this.store.getNodes('flow')
    const target = context.target
    const detail = context.detailLevel
    const MAX_BRANCH_DEPTH = 3 // Enforce max depth 3

    for (const flow of flows) {
      if (!isFlowNode(flow)) continue
      if (target && flow.name !== target && flow.id !== target) continue

      result.elements.push({
        id: flow.id,
        label: `Flow: ${flow.name}`,
        kind: 'flow',
        source: flow.source,
        verified: true,
        metadata: { trigger: flow.trigger, description: flow.description },
      })

      // Level 0: Flow summary only (no individual step elements)
      if (detail === 0) continue

      // Level 1: Enforce max branch depth 3 with summary box
      // Level 2: Show all steps
      const stepsToRender = detail === 1 && flow.steps.length > MAX_BRANCH_DEPTH + 1
        ? flow.steps.slice(0, MAX_BRANCH_DEPTH)
        : flow.steps

      for (let i = 0; i < stepsToRender.length; i++) {
        const stepId = `${flow.id}:step:${i}`
        result.elements.push({
          id: stepId,
          label: `Step ${i + 1}: ${stepsToRender[i]}`,
          kind: 'step',
          source: 'inferred',
          verified: true,
        })
        if (i === 0) {
          result.edges.push({
            from: flow.id,
            to: stepId,
            kind: 'calls',
            label: 'starts_with',
          })
        } else {
          result.edges.push({
            from: `${flow.id}:step:${i - 1}`,
            to: stepId,
            kind: 'calls',
            label: 'next',
          })
        }
      }

      // If collapsed at detail level 1
      if (detail === 1 && flow.steps.length > MAX_BRANCH_DEPTH + 1) {
        const remainingCount = flow.steps.length - MAX_BRANCH_DEPTH
        const summaryId = `${flow.id}:step:summary`
        result.elements.push({
          id: summaryId,
          label: `[...${remainingCount} more steps]`,
          kind: 'step_summary',
          source: 'inferred',
          verified: true,
        })
        result.edges.push({
          from: `${flow.id}:step:${MAX_BRANCH_DEPTH - 1}`,
          to: summaryId,
          kind: 'calls',
          label: 'continues',
        })
      }
    }
  }

  private renderDataflow(context: ViewContext, result: ViewResult): void {
    const files = this.store.getNodes('file')
    const datastores = this.store.getNodes('datastore')
    const edges = this.store.getEdges()
    const detail = context.detailLevel

    const dataFlowEdges = edges.filter(
      (e) => e.kind === 'reads' || e.kind === 'writes' || e.kind === 'exposes' || e.kind === 'depends_on',
    )

    const connectedNodeIds = new Set<string>()
    for (const e of dataFlowEdges) {
      connectedNodeIds.add(e.from)
      connectedNodeIds.add(e.to)
    }

    for (const file of files) {
      if (!isFileNode(file)) continue
      if (detail === 0 && !connectedNodeIds.has(file.id)) continue
      result.elements.push({
        id: file.id,
        label: detail === 0 ? file.path.split('/').pop() || file.path : file.path,
        kind: 'file',
        source: file.source,
        verified: true,
        metadata: detail >= 2 ? { reads: file.reads, writes: file.writes } : undefined,
      })
    }

    for (const ds of datastores) {
      result.elements.push({
        id: ds.id,
        label: (ds as any).name || ds.id,
        kind: 'datastore',
        source: ds.source,
        verified: true,
      })
    }

    for (const edge of dataFlowEdges) {
      result.edges.push({
        from: edge.from,
        to: edge.to,
        kind: edge.kind,
        label: edge.kind,
      })
    }
  }

  /** The folders that hold files, with what is known about them. */
  private folders(): Array<Pick<ModuleNode, 'id' | 'path' | 'source'> & { purpose?: unknown }> {
    const known = this.store.getNodes<ModuleNode>('module')
    const ids = new Set(known.map((module) => module.id))
    const found = new Set(this.store.getNodes('file').filter(isFileNode).map((file) => pathDir(file.path)))
    const others = [...found].filter((id) => !ids.has(id)).sort()
    return [...known, ...others.map((id) => ({ id, path: id.slice('module:'.length), source: 'parsed' as const }))]
  }

  private renderStructure(context: ViewContext, result: ViewResult): void {
    const modules = this.folders()
    const files = this.store.getNodes('file')
    const symbols = this.store.getNodes('symbol')
    const detail = context.detailLevel

    for (const module of modules) {
      result.elements.push({
        id: module.id,
        label: module.path,
        kind: 'module',
        source: module.source,
        verified: true,
        metadata: { purpose: module.purpose },
      })
    }

    const parents = modules
      .filter((module) => module.path !== '.')
      .map((module) => ({ module, parent: modules.find((other) => other.id === pathDir(module.path)) }))
    for (const { module, parent } of parents) {
      if (parent) result.edges.push({ from: parent.id, to: module.id, kind: 'part_of', label: 'contains' })
    }

    if (detail >= 1) {
      for (const file of files) {
        if (!isFileNode(file)) continue
        result.elements.push({
          id: file.id,
          label: file.path,
          kind: 'file',
          source: file.source,
          verified: true,
        })
        result.edges.push({
          from: pathDir(file.path),
          to: file.id,
          kind: 'part_of',
          label: 'contains',
        })
      }
    }

    if (detail >= 2) {
      for (const sym of symbols) {
        if (!isSymbolNode(sym)) continue
        result.elements.push({
          id: sym.id,
          label: `${sym.name} (${sym.symbolKind})`,
          kind: 'symbol',
          source: sym.source,
          verified: true,
          metadata: { signature: sym.signature },
        })
        result.edges.push({
          from: `file:${sym.file}`,
          to: sym.id,
          kind: 'part_of',
          label: 'declares',
        })
      }
    }
  }

  private renderFileDetails(context: ViewContext, result: ViewResult): void {
    const target = context.target
    if (!target) return

    const fileNode = this.store.getNode(target.startsWith('file:') ? target : `file:${target}`)
    if (!fileNode || !isFileNode(fileNode)) return

    const detail = context.detailLevel

    result.elements.push({
      id: fileNode.id,
      label: fileNode.path,
      kind: 'file',
      source: fileNode.source,
      verified: true,
      metadata: {
        purpose: fileNode.purpose.text,
        language: fileNode.language,
        hash: fileNode.hash,
        changeRisk: fileNode.changeRisk,
        imports: detail >= 1 ? fileNode.imports : undefined,
        exports: detail >= 1 ? fileNode.exports : undefined,
        importedBy: detail >= 1 ? fileNode.importedBy : undefined,
        reads: detail >= 2 ? fileNode.reads : undefined,
        writes: detail >= 2 ? fileNode.writes : undefined,
        invariants: detail >= 2 ? fileNode.invariants : undefined,
      },
    })

    if (detail >= 1) {
      for (const caller of fileNode.importedBy) {
        result.elements.push({
          id: caller,
          label: caller.replace('file:', ''),
          kind: 'file',
          source: 'parsed',
          verified: true,
        })
        result.edges.push({
          from: caller,
          to: fileNode.id,
          kind: 'imports',
          label: 'imported_by',
        })
      }
    }
  }

  private renderUsecases(context: ViewContext, result: ViewResult): void {
    const usecases = this.store.getNodes('usecase')
    const flows = this.store.getNodes('flow')
    const detail = context.detailLevel

    for (const usecase of usecases) {
      if (!isUsecaseNode(usecase)) continue
      result.elements.push({
        id: usecase.id,
        label: `Usecase: ${usecase.actor} → ${usecase.flows.join(', ')}`,
        kind: 'usecase',
        source: usecase.source,
        verified: true,
        metadata: { actor: usecase.actor, files: detail >= 1 ? usecase.files : undefined },
      })
    }

    if (detail >= 1) {
      for (const flow of flows) {
        if (!isFlowNode(flow)) continue
        result.elements.push({
          id: flow.id,
          label: `Flow: ${flow.name}`,
          kind: 'flow',
          source: flow.source,
          verified: true,
        })
      }
    }
  }

  private renderDependencyMatrix(context: ViewContext, result: ViewResult): void {
    const modules = this.folders()
    const matrix: Record<string, Record<string, boolean>> = Object.fromEntries(
      modules.map((m) => [m.id, Object.fromEntries(modules.map((n) => [n.id, false]))])
    )
    const folderOf = (id: string) => (id.startsWith('file:') ? pathDir(id.slice('file:'.length)) : id)

    result.elements.push({
      id: 'dependency-matrix',
      label: 'Dependency Matrix',
      kind: 'matrix',
      source: 'parsed',
      verified: true,
      metadata: { matrix },
    })
    for (const m of modules) {
      result.elements.push({ id: m.id, label: m.path, kind: 'module', source: m.source, verified: true })
    }
    for (const edge of this.store.getEdges('imports')) {
      const from = folderOf(edge.from)
      const to = folderOf(edge.to)
      if (from === to || matrix[from]?.[to] !== false) continue
      matrix[from][to] = true
      result.edges.push({ from, to, kind: 'imports', label: 'uses' })
    }

  }

  private renderSequence(context: ViewContext, result: ViewResult): void {
    const flows = this.store.getNodes('flow')
    const target = context.target

    for (const flow of flows) {
      if (!isFlowNode(flow)) continue
      if (target && flow.name !== target && flow.id !== target) continue

      result.elements.push({
        id: flow.id,
        label: `Sequence: ${flow.name}`,
        kind: 'sequence',
        source: flow.source,
        verified: true,
        metadata: { steps: flow.steps, trigger: flow.trigger },
      })
    }
  }

  private renderLayers(context: ViewContext, result: ViewResult): void {
    const files = this.store.getNodes('file')
    const edges = this.store.getEdges('imports')
    const detail = context.detailLevel

    const layers: Record<string, string[]> = {
      frontend: [],
      api: [],
      backend: [],
    }

    for (const file of files) {
      if (!isFileNode(file)) continue
      const layer = this.inferLayer(file.path)
      layers[layer].push(file.id)

      if (detail >= 1) {
        result.elements.push({
          id: file.id,
          label: file.path,
          kind: 'file',
          source: file.source,
          verified: true,
          metadata: { layer },
        })
      }
    }

    result.elements.push({
      id: 'layers',
      label: 'Layered Architecture',
      kind: 'layers',
      source: 'declared',
      verified: true,
      metadata: { layers },
    })

    for (const edge of edges) {
      const fromFile = this.store.getNode(edge.from)
      const toFile = this.store.getNode(edge.to)
      if (fromFile && toFile && isFileNode(fromFile) && isFileNode(toFile)) {
        const fromLayer = this.inferLayer(fromFile.path)
        const toLayer = this.inferLayer(toFile.path)
        if (fromLayer !== toLayer) {
          // Rule violation: Frontend directly importing backend bypassing API
          const isViolation = fromLayer === 'frontend' && toLayer === 'backend'

          result.edges.push({
            from: edge.from,
            to: edge.to,
            kind: edge.kind,
            label: isViolation ? `VIOLATION: ${fromLayer} → ${toLayer}` : `${fromLayer} → ${toLayer}`,
            violation: isViolation,
          })
        }
      }
    }
  }

  private renderRoutes(context: ViewContext, result: ViewResult): void {
    const routes = this.store.getNodes('route')
    const detail = context.detailLevel

    if (detail === 0) {
      // Group by base path
      const basePaths = new Set<string>()
      for (const route of routes) {
        if (!isRouteNode(route)) continue
        const base = '/' + (route.path.split('/')[1] || '')
        basePaths.add(base)
      }
      for (const base of basePaths) {
        result.elements.push({
          id: `route-group:${base}`,
          label: `API Group: ${base}`,
          kind: 'route_group',
          source: 'parsed',
          verified: true,
        })
      }
      return
    }

    for (const route of routes) {
      if (!isRouteNode(route)) continue
      result.elements.push({
        id: route.id,
        label: detail === 1 ? `${route.method} ${route.path}` : `${route.method} ${route.path} -> ${route.handler}`,
        kind: 'route',
        source: route.source,
        verified: true,
        metadata: { handler: route.handler, path: route.path },
      })
    }
  }

  private renderDataModel(context: ViewContext, result: ViewResult): void {
    const datastores = this.store.getNodes<DatastoreNode>('datastore')
    const detail = context.detailLevel

    for (const ds of datastores) {
      result.elements.push({
        id: ds.id,
        label: detail === 0 ? ds.name : `${ds.name} (${ds.datastoreKind})`,
        kind: 'datastore',
        source: ds.source,
        verified: true,
        metadata: {
          kind: ds.datastoreKind,
          schema: ds.schemaReference,
          detail: detail >= 2 ? 'full' : 'summary',
        },
      })
    }

    // Tables read from SQL files. Prisma models are on the map both ways, so those are already listed
    const listed = new Set(datastores.map((ds) => ds.name))
    for (const table of this.store.getNodes<TableNode>('table')) {
      if (listed.has(table.name)) continue
      result.elements.push({
        id: table.id,
        label: table.name,
        kind: 'table',
        source: table.source,
        verified: true,
        metadata: { kind: 'table', columns: table.columns ?? [] },
      })
    }
  }

  private renderRiskHeatmap(context: ViewContext, result: ViewResult): void {
    const files = this.store.getNodes('file')

    for (const file of files) {
      if (!isFileNode(file)) continue
      const riskScore = this.computeRiskScore(file)
      result.elements.push({
        id: file.id,
        label: `${file.path} (risk: ${riskScore})`,
        kind: 'file',
        source: file.source,
        verified: true,
        metadata: { riskScore, changeRisk: file.changeRisk, size: file.size },
      })
    }
  }

  private renderTestCoverage(context: ViewContext, result: ViewResult): void {
    const edges = [
      ...this.store.getEdges('covers'),
      ...this.store.getEdges('validates'),
      ...this.store.getEdges('tests'),
    ]
    const files = this.store.getNodes('file')

    const testedFiles = new Set(edges.map((e) => e.to))

    for (const file of files) {
      if (!isFileNode(file)) continue
      result.elements.push({
        id: file.id,
        label: file.path,
        kind: 'file',
        source: file.source,
        verified: true,
        metadata: { hasTests: testedFiles.has(file.id) },
      })
    }
  }

  private renderExternalDependencies(context: ViewContext, result: ViewResult): void {
    const externals = this.store.getNodes<ExternalNode>('external')

    for (const ext of externals) {
      result.elements.push({
        id: ext.id,
        label: ext.name,
        kind: 'external',
        source: ext.source,
        verified: true,
        metadata: { version: ext.version },
      })
    }
  }

  private renderConfig(context: ViewContext, result: ViewResult): void {
    const configs = this.store.getNodes<ConfigNode>('config')

    for (const config of configs) {
      result.elements.push({
        id: config.id,
        label: config.name,
        kind: 'config',
        source: config.source,
        verified: true,
        metadata: { default: config.parsedDefault, sourceFile: config.sourceFile },
      })
    }
  }

  private renderTimeline(context: ViewContext, result: ViewResult): void {
    const revisions = this.store.getRevisions()

    for (const rev of revisions) {
      result.elements.push({
        id: rev.id,
        label: `Revision ${rev.id}`,
        kind: 'revision',
        source: 'parsed',
        verified: true,
        metadata: { timestamp: rev.timestamp, gitCommit: rev.gitCommit, changedNodeCount: rev.changedNodeCount },
      })
    }
  }

  private renderDecisions(context: ViewContext, result: ViewResult): void {
    const decisions = this.store.getNodes('decision')

    for (const decision of decisions) {
      result.elements.push({
        id: decision.id,
        label: `Decision: ${(decision as any).text}`,
        kind: 'decision',
        source: decision.source,
        verified: true,
        metadata: { date: (decision as any).date, status: (decision as any).status },
      })
    }
  }

  private renderOwnership(context: ViewContext, result: ViewResult): void {
    const owners = this.store.getNodes<OwnerNode>('owner')
    const modules = this.store.getNodes<ModuleNode>('module')

    for (const owner of owners) {
      result.elements.push({
        id: owner.id,
        label: owner.name,
        kind: 'owner',
        source: owner.source,
        verified: true,
        metadata: { handle: owner.handle, pathPatterns: owner.pathPatterns },
      })
    }

    for (const module of modules) {
      result.elements.push({
        id: module.id,
        label: module.path,
        kind: 'module',
        source: module.source,
        verified: true,
      })
    }
  }

  private formatOutput(context: ViewContext, result: ViewResult): void {
    if (context.outputFormat === 'mermaid') {
      if (context.viewKind === 'data') {
        result.mermaid = this.toMermaidErDiagram(result)
      } else {
        result.mermaid = this.toMermaid(result)
      }
    }
    if (context.outputFormat === 'json') {
      result.json = { elements: result.elements, edges: result.edges }
    }
    if (context.outputFormat === 'html') {
      result.html = this.toHtml(result)
    }
  }

  private toMermaidErDiagram(result: ViewResult): string {
    const lines: string[] = []
    lines.push('```mermaid')
    lines.push('erDiagram')

    for (const el of result.elements) {
      const entityName = el.label.replace(/[^a-zA-Z0-9_]/g, '_')
      lines.push(`    ${entityName} {`)
      lines.push('        string id PK')
      if (el.metadata && (el.metadata as any).kind) {
        lines.push(`        string type "${(el.metadata as any).kind}"`)
      }
      lines.push('    }')
    }

    lines.push('```')
    return lines.join('\n')
  }

  private toMermaid(result: ViewResult): string {
    const lines: string[] = []
    lines.push('```mermaid')
    lines.push('flowchart TD')

    const escMermaid = (s: string) =>
      s
        .replace(/["\n\r]/g, "'")
        .replace(/[[\](){};]/g, ' ')
        .replace(/-->/g, '->')
        .replace(/\s+/g, ' ')
        .trim()

    for (const el of result.elements) {
      const safeId = el.id.replace(/[^a-zA-Z0-9_]/g, '_')
      const safeLabel = escMermaid(el.label)
      lines.push(`    ${safeId}["${safeLabel}"]`)
    }

    for (let idx = 0; idx < result.edges.length; idx++) {
      const edge = result.edges[idx]
      const fromId = edge.from.replace(/[^a-zA-Z0-9_]/g, '_')
      const toId = edge.to.replace(/[^a-zA-Z0-9_]/g, '_')
      if (edge.violation) {
        // Highlight violating cross-layer edges with dotted red alert
        lines.push(`    ${fromId} -. "${escMermaid(edge.label || 'VIOLATION')}" .-> ${toId}`)
        lines.push(`    linkStyle ${idx} stroke:#ff0000,stroke-width:3px`)
      } else {
        const label = edge.label ? `-- "${escMermaid(edge.label)}" -->` : '-->'
        lines.push(`    ${fromId} ${label} ${toId}`)
      }
    }

    lines.push('```')
    return lines.join('\n')
  }

  private toHtml(result: ViewResult): string {
    const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))
    let html = '<div class="esc-view">\n'
    html += `<h3>${esc(result.viewKind)} (level ${result.detailLevel})</h3>\n`
    html += '<ul>\n'
    for (const el of result.elements) {
      html += `  <li>${esc(el.id)}: ${esc(el.label)} (${esc(el.kind)})</li>\n`
    }
    html += '</ul>\n'
    html += '<h4>Edges</h4>\n<ul>\n'
    for (const edge of result.edges) {
      const violationBadge = edge.violation ? ' <span style="color:red;font-weight:bold;">[VIOLATION]</span>' : ''
      html += `  <li>${esc(edge.from)} → ${esc(edge.to)} (${esc(edge.kind)})${violationBadge}</li>\n`
    }
    html += '</ul>\n</div>'
    return html
  }

  private getNodeLabel(node: any, detail: DetailLevel): string {
    if (node.kind === 'file') return detail === 0 ? node.path.split('/').pop() || node.path : node.path
    if (node.kind === 'symbol') return detail <= 1 ? node.name : `${node.name}: ${node.signature || node.symbolKind}`
    if (node.kind === 'route') return `${node.method} ${node.path}`
    if (node.kind === 'flow') return `Flow: ${node.name}`
    if (node.kind === 'usecase') return `Usecase: ${node.actor}`
    return node.name || node.id
  }

  private getNodeMetadata(node: any, detail: DetailLevel): Record<string, unknown> {
    const meta: Record<string, unknown> = {}
    if (node.kind === 'file') {
      meta.language = node.language
      meta.hash = node.hash
      meta.purpose = node.purpose?.text
      if (detail >= 2) {
        meta.invariants = node.invariants
        meta.changeRisk = node.changeRisk
      }
    }
    if (node.kind === 'symbol') {
      meta.signature = node.signature
      meta.file = node.file
      meta.kind = node.symbolKind
    }
    return meta
  }

  private inferLayer(filePath: string): 'frontend' | 'api' | 'backend' {
    const lower = filePath.toLowerCase()
    if (lower.includes('app/') || lower.includes('component') || lower.includes('page') || lower.includes('ui/')) return 'frontend'
    if (lower.includes('route') || lower.includes('api/') || lower.includes('controller')) return 'api'
    return 'backend'
  }

  private computeRiskScore(file: any): number {
    let score = 0
    score += (file.importedBy?.length ?? 0) * 10
    score += (file.imports?.length ?? 0) * 5
    score += file.size > 5000 ? 10 : 0
    return Math.min(score, 100)
  }
}

function pathDir(filePath: string): string {
  const parts = filePath.replace(/\\/g, '/').split('/')
  parts.pop()
  return `module:${parts.join('/') || '.'}`
}
