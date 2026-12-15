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
import { parseGoFile } from '../parse/go'
import { SymbolNode, RouteNode, TableNode, ColumnNode, ConfigNode, FlowNode } from '../model/node-types'
import { Edge } from '../model/edge-types'
import { createStaticEvidence } from '../model/evidence'
import { SecurityAuthorizer } from '../security/authorizer'

export class GoAdapter implements EscAdapter {
  id = 'adapter:go'
  version = '1.3.0'
  domain = 'backend'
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
    if (ext === '.go' || base === 'go.mod') {
      return { supported: true, confidence: 1.0 }
    }
    return { supported: false, confidence: 0 }
  }

  async extract(input: FileDescriptor, context: AdapterContext): Promise<ExtractionResult> {
    this._diagnostics = []
    const relPath = input.filePath.replace(/\\/g, '/')
    if (!relPath.endsWith('.go')) {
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

    const parsed = parseGoFile(content)
    const nodes: any[] = []
    const edges: Edge[] = []
    const ev = [createStaticEvidence({ file: relPath, method: 'go_parser', parser: 'go' })]

    for (const s of parsed.structs) {
      nodes.push({
        kind: 'symbol',
        id: `symbol:${relPath}#${s.name}`,
        name: s.name,
        symbolKind: s.kind,
        signature: `type ${s.name}`,
        file: relPath,
        startLine: s.line,
        endLine: s.endLine,
        source: 'parsed',
      } satisfies SymbolNode)
    }

    for (const fn of parsed.functions) {
      nodes.push({
        kind: 'symbol',
        id: `symbol:${relPath}#${fn.name}`,
        name: fn.name,
        symbolKind: fn.receiver ? 'method' : 'function',
        signature: fn.signature,
        file: relPath,
        startLine: fn.line,
        endLine: fn.endLine,
        source: 'parsed',
      } satisfies SymbolNode)
    }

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

    for (const tbl of parsed.tables) {
      const tableId = `table:${tbl.tableName}`
      nodes.push({
        id: tableId,
        kind: 'table',
        name: tbl.tableName,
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

    for (const rt of parsed.readsTables) {
      edges.push({ from: `file:${relPath}`, to: `table:${rt}`, kind: 'reads', source: 'parsed', resolved: false, evidence: ev })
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
        description: `Go flow in ${fl.name} at line ${fl.line}`,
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
    }
  }
}
