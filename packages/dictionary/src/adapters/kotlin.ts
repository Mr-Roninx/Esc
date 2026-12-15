import * as fs from 'fs'
import * as path from 'path'
import {
  EscAdapter,
  FileDescriptor,
  SupportDecision,
  AdapterContext,
  ExtractionResult,
  CapabilityLevel,
} from './types'
import { parseJvmFile } from '../parse/jvm'
import {
  SymbolNode,
  RouteNode,
  TableNode,
  ColumnNode,
  ComponentNode,
  ConfigNode,
  FlowNode,
} from '../model/node-types'
import { Edge } from '../model/edge-types'
import { createStaticEvidence } from '../model/evidence'
import { SecurityAuthorizer } from '../security/authorizer'

export class KotlinAdapter implements EscAdapter {
  id = 'adapter:kotlin'
  version = '1.3.0'
  domain = 'polyglot'
  private _diagnostics: string[] = []

  capabilities(): CapabilityLevel[] {
    return ['L0_Discover', 'L1_Parse', 'L2_Resolve', 'L3_Validate']
  }

  diagnostics(): string[] {
    return this._diagnostics
  }

  supports(input: FileDescriptor): SupportDecision {
    const ext = input.extension.toLowerCase()
    const base = path.basename(input.filePath).toLowerCase()
    if (ext === '.kt' || ext === '.kts' || base === 'build.gradle.kts') {
      return { supported: true, confidence: 1.0 }
    }
    return { supported: false, confidence: 0 }
  }

  async extract(input: FileDescriptor, context: AdapterContext): Promise<ExtractionResult> {
    this._diagnostics = []
    const relPath = input.filePath.replace(/\\/g, '/')
    if (!relPath.endsWith('.kt')) {
      return { nodes: [], edges: [] }
    }

    const fullPath = SecurityAuthorizer.assertPathContained(context.projectRoot, input.filePath)
    let content = input.content
    if (!content && fs.existsSync(fullPath)) {
      content = fs.readFileSync(fullPath, 'utf-8')
    }
    if (!content) {
      return { nodes: [], edges: [] }
    }

    const parsed = parseJvmFile(content, 'kotlin')
    const nodes: any[] = []
    const edges: Edge[] = []
    const ev = [createStaticEvidence({ file: relPath, method: 'kotlin_parser', parser: 'kotlin' })]
    const uiComponents: any[] = []

    for (const t of parsed.types) {
      nodes.push({
        kind: 'symbol',
        id: `symbol:${relPath}#${t.name}`,
        name: t.name,
        symbolKind: t.kind,
        signature: `${t.kind} ${t.name}`,
        file: relPath,
        startLine: t.line,
        endLine: t.endLine,
        source: 'parsed',
      } satisfies SymbolNode)
    }

    for (const m of parsed.methods) {
      nodes.push({
        kind: 'symbol',
        id: `symbol:${relPath}#${m.className ? `${m.className}.${m.name}` : m.name}`,
        name: m.name,
        symbolKind: m.className ? 'method' : 'function',
        signature: m.signature,
        file: relPath,
        startLine: m.line,
        endLine: m.endLine,
        source: 'parsed',
      } satisfies SymbolNode)
    }

    // Backend HTTP Routes (Spring Boot / Ktor)
    for (const r of parsed.routes) {
      const routeId = `route:${r.method}:${r.path}`
      nodes.push({
        kind: 'route',
        id: routeId,
        method: r.method,
        path: r.path,
        handler: r.handler,
        auth: r.auth,
        source: 'parsed',
      } satisfies RouteNode)
      edges.push({ from: `file:${relPath}`, to: routeId, kind: 'exposes', source: 'parsed', resolved: true, evidence: ev })
    }

    // Retrofit client interface invocations
    for (const rc of parsed.retrofitCalls) {
      edges.push({
        from: `file:${relPath}`,
        to: `route:${rc.method}:${rc.path}`,
        kind: 'invokes',
        source: 'parsed',
        resolved: false,
        evidence: ev,
      })
    }

    // Jetpack Compose @Composable UI components
    for (const comp of parsed.composeComponents) {
      const compId = `component:${relPath}#${comp.name}`
      nodes.push({
        id: compId,
        kind: 'component',
        name: comp.name,
        file: relPath,
        framework: 'compose',
        renderedComponents: comp.children,
        source: 'parsed',
      } satisfies ComponentNode)
      edges.push({ from: `file:${relPath}`, to: compId, kind: 'exposes', source: 'parsed', resolved: true, evidence: ev })
      for (const child of comp.children) {
        edges.push({ from: compId, to: `component:${child}`, kind: 'renders', source: 'parsed', resolved: false, evidence: ev })
      }
      uiComponents.push({
        id: compId,
        name: comp.name,
        file: relPath,
        line: comp.line,
        isPage: /screen|view|activity/i.test(comp.name) || /\/ui\/|\/screens\//i.test(relPath),
        elements: comp.buttons.map((b, idx) => ({
          id: `el:${relPath}#${b.tag}:${b.line}:${idx}`,
          tag: b.tag,
          label: b.label,
          file: relPath,
          line: b.line,
          eventHandlers: [],
          valuesBound: [],
        })),
        stateValues: [],
        outgoingApiCalls: [],
      })
    }

    // Entities & Tables (JPA / Room / Exposed)
    for (const tbl of parsed.tables) {
      const tableId = `table:${tbl.tableName}`
      nodes.push({
        id: tableId,
        kind: 'table',
        name: tbl.tableName,
        database: tbl.name,
        columns: tbl.columns.map((c) => c.name),
        source: 'parsed',
      } satisfies TableNode)
      for (const col of tbl.columns) {
        nodes.push({
          id: `column:${tbl.tableName}.${col.name}`,
          kind: 'column',
          table: tbl.tableName,
          name: col.name,
          dataType: col.dataType,
          source: 'parsed',
        } satisfies ColumnNode)
      }
      edges.push({ from: `file:${relPath}`, to: tableId, kind: 'writes', source: 'parsed', resolved: true, evidence: ev })
    }

    for (const repoTable of parsed.repoReadsTables) {
      edges.push({
        from: `file:${relPath}`,
        to: `table:${repoTable}`,
        kind: 'reads',
        source: 'parsed',
        resolved: false,
        evidence: ev,
      })
    }

    for (const envName of parsed.envVars) {
      const cfgId = `config:${envName}`
      nodes.push({
        kind: 'config',
        id: cfgId,
        name: envName,
        parsedDefault: '',
        sourceFile: relPath,
        source: 'parsed',
      } satisfies ConfigNode)
      edges.push({ from: `file:${relPath}`, to: cfgId, kind: 'reads_config', source: 'parsed', resolved: true, evidence: ev })
    }

    for (const fl of parsed.flows) {
      const flowId = `flow:${relPath}:${fl.name}`
      nodes.push({
        kind: 'flow',
        id: flowId,
        name: fl.name,
        trigger: fl.name,
        steps: fl.steps.map((s) => s.label),
        description: `Kotlin flow in ${fl.name} at line ${fl.line}`,
        file: relPath,
        line: fl.line,
        detailedSteps: fl.steps,
        source: 'parsed',
      } satisfies FlowNode)
      edges.push({ from: `file:${relPath}`, to: flowId, kind: 'realizes', source: 'parsed', resolved: true, evidence: ev })
    }

    for (const callee of parsed.calls) {
      edges.push({ from: `file:${relPath}`, to: `symbol:${callee}`, kind: 'calls', source: 'parsed', resolved: false, evidence: ev })
    }

    return {
      nodes,
      edges,
      fileImports: parsed.imports,
      fileExports: parsed.exports,
      authSignals: parsed.authSignals,
      uiComponents: uiComponents.length > 0 ? uiComponents : undefined,
    }
  }
}
