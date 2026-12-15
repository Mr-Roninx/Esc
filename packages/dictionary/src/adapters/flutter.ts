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
import { parseDartFile } from '../parse/dart'
import { SymbolNode, ComponentNode, PageNode, TableNode, ColumnNode, FlowNode } from '../model/node-types'
import { Edge } from '../model/edge-types'
import { createStaticEvidence } from '../model/evidence'
import { SecurityAuthorizer } from '../security/authorizer'

export class FlutterAdapter implements EscAdapter {
  id = 'adapter:flutter'
  version = '1.3.0'
  domain = 'frontend'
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
    if (ext === '.dart' || base === 'pubspec.yaml') {
      return { supported: true, confidence: 1.0 }
    }
    return { supported: false, confidence: 0 }
  }

  async extract(input: FileDescriptor, context: AdapterContext): Promise<ExtractionResult> {
    this._diagnostics = []
    const relPath = input.filePath.replace(/\\/g, '/')
    if (!relPath.endsWith('.dart')) {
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

    const parsed = parseDartFile(content)
    const nodes: any[] = []
    const edges: Edge[] = []
    const ev = [createStaticEvidence({ file: relPath, method: 'dart_parser', parser: 'dart' })]
    const fileExports: NonNullable<ExtractionResult['fileExports']> = []
    const uiComponents: any[] = []

    // Classes -> Symbols, Flutter Components, or Drift/Isar Tables
    for (const cls of parsed.classes) {
      nodes.push({
        kind: 'symbol',
        id: `symbol:${relPath}#${cls.name}`,
        name: cls.name,
        symbolKind: 'class',
        signature: cls.superClass ? `class ${cls.name} extends ${cls.superClass}` : `class ${cls.name}`,
        file: relPath,
        startLine: cls.line,
        endLine: cls.endLine,
        source: 'parsed',
      } satisfies SymbolNode)

      if (!cls.name.startsWith('_')) {
        fileExports.push({ name: cls.name, kind: 'class', signature: cls.name })
      }

      if (cls.isWidget) {
        const compId = `component:${relPath}#${cls.name}`
        const compNode: ComponentNode = {
          id: compId,
          kind: 'component',
          name: cls.name,
          file: relPath,
          framework: 'flutter',
          renderedComponents: parsed.renderedWidgets,
          endpointsCalled: parsed.apiCalls.map((a) => a.path),
          source: 'parsed',
        }
        nodes.push(compNode)
        edges.push({ from: `file:${relPath}`, to: compId, kind: 'exposes', source: 'parsed', resolved: true, evidence: ev })

        for (const child of parsed.renderedWidgets) {
          edges.push({ from: compId, to: `component:${child}`, kind: 'renders', source: 'parsed', resolved: false, evidence: ev })
        }
        for (const api of parsed.apiCalls) {
          edges.push({
            from: compId,
            to: `route:${api.method}:${api.path}`,
            kind: 'invokes',
            source: 'parsed',
            resolved: false,
            evidence: ev,
          })
        }

        uiComponents.push({
          id: compId,
          name: cls.name,
          file: relPath,
          line: cls.line,
          isPage: /screen|page|view/i.test(relPath) || /Screen|Page|View$/.test(cls.name),
          elements: parsed.uiElements.map((el, idx) => ({
            id: `el:${relPath}#${el.tag}:${el.line}:${idx}`,
            tag: el.tag,
            label: el.label,
            file: relPath,
            line: el.line,
            eventHandlers: el.apiCalls.length > 0 ? [{ event: 'onPressed', apiCalls: el.apiCalls }] : [],
            valuesBound: [],
          })),
          stateValues: [],
          outgoingApiCalls: parsed.apiCalls.map((a) => a.path),
        })
      }

      if (cls.isEntityModel) {
        const tableName = cls.name.replace(/Table$/, '')
        const tableId = `table:${tableName}`
        const colNames = cls.columns.map((c) => c.name)
        nodes.push({
          id: tableId,
          kind: 'table',
          name: tableName,
          columns: colNames,
          source: 'parsed',
        } satisfies TableNode)
        for (const col of cls.columns) {
          nodes.push({
            id: `column:${tableName}.${col.name}`,
            kind: 'column',
            table: tableName,
            name: col.name,
            dataType: col.dataType,
            source: 'parsed',
          } satisfies ColumnNode)
        }
        edges.push({ from: `file:${relPath}`, to: tableId, kind: 'writes', source: 'parsed', resolved: true, evidence: ev })
      }
    }

    // Service / non-widget files making direct HTTP calls
    if (!parsed.classes.some((c) => c.isWidget)) {
      for (const api of parsed.apiCalls) {
        edges.push({
          from: `file:${relPath}`,
          to: `route:${api.method}:${api.path}`,
          kind: 'invokes',
          source: 'parsed',
          resolved: false,
          evidence: ev,
        })
      }
    }

    // Functions & methods -> Symbols
    for (const fn of parsed.functions) {
      nodes.push({
        kind: 'symbol',
        id: `symbol:${relPath}#${fn.className ? `${fn.className}.${fn.name}` : fn.name}`,
        name: fn.name,
        symbolKind: fn.className ? 'method' : 'function',
        signature: fn.signature,
        file: relPath,
        startLine: fn.line,
        endLine: fn.endLine,
        source: 'parsed',
      } satisfies SymbolNode)
      if (!fn.className && !fn.name.startsWith('_')) {
        fileExports.push({ name: fn.name, kind: 'function', signature: fn.signature })
      }
    }

    // GoRouter / Navigator pages
    for (const pr of parsed.pageRoutes) {
      const pageId = `page:${pr.path}`
      nodes.push({
        id: pageId,
        kind: 'page',
        routePath: pr.path,
        file: relPath,
        componentName: pr.componentName,
        source: 'parsed',
      } satisfies PageNode)
      edges.push({ from: `file:${relPath}`, to: pageId, kind: 'exposes', source: 'parsed', resolved: true, evidence: ev })
      if (pr.componentName) {
        edges.push({ from: pageId, to: `component:${pr.componentName}`, kind: 'renders', source: 'parsed', resolved: false, evidence: ev })
      }
    }

    // Logic flows
    for (const fl of parsed.flows) {
      const flowId = `flow:${relPath}:${fl.name}`
      nodes.push({
        kind: 'flow',
        id: flowId,
        name: fl.name,
        trigger: fl.name,
        steps: fl.steps.map((s) => s.label),
        description: `Dart flow in ${fl.name} at line ${fl.line}`,
        file: relPath,
        line: fl.line,
        detailedSteps: fl.steps,
        source: 'parsed',
      } satisfies FlowNode)
      edges.push({ from: `file:${relPath}`, to: flowId, kind: 'realizes', source: 'parsed', resolved: true, evidence: ev })
    }

    // Call edges for cross-file symbol resolution
    for (const callee of parsed.calls) {
      edges.push({
        from: `file:${relPath}`,
        to: `symbol:${callee}`,
        kind: 'calls',
        source: 'parsed',
        resolved: false,
        evidence: ev,
      })
    }

    return {
      nodes,
      edges,
      fileImports: parsed.imports,
      fileExports,
      authSignals: parsed.authSignals,
      uiComponents: uiComponents.length > 0 ? uiComponents : undefined,
    }
  }
}
