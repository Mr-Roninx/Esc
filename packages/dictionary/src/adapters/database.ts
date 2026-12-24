import * as fs from 'fs'
import * as path from 'path'
import {
  EscAdapter,
  FileDescriptor,
  SupportDecision,
  AdapterContext,
  ExtractionResult,
  CapabilityLevel,
  ValidationResult,
  ValidationIssue,
  RuntimeEvidenceInput,
} from './types'
import { TableNode, ColumnNode, MigrationNode, RuntimeObservationNode } from '../model/node-types'
import { Edge } from '../model/edge-types'
import { createStaticEvidence, createObservedEvidence } from '../model/evidence'
import { SecurityAuthorizer } from '../security/authorizer'

export class DatabaseAdapter implements EscAdapter {
  id = 'adapter:database'
  version = '1.3.0'
  domain = 'database'
  private _diagnostics: string[] = []

  capabilities(): CapabilityLevel[] {
    return ['L0_Discover', 'L1_Parse', 'L2_Resolve', 'L3_Validate', 'L4_Observe']
  }

  diagnostics(): string[] {
    return this._diagnostics
  }

  supports(input: FileDescriptor): SupportDecision {
    const p = input.filePath.toLowerCase()
    if (p.endsWith('.sql') || p.endsWith('.prisma')) {
      return { supported: true, confidence: 1.0 }
    }
    return { supported: false, confidence: 0 }
  }

  async extract(input: FileDescriptor, context: AdapterContext): Promise<ExtractionResult> {
    this._diagnostics = []
    const nodes: (TableNode | ColumnNode | MigrationNode)[] = []
    const edges: Edge[] = []
    const relPath = input.filePath.replace(/\\/g, '/')
    const fullPath = SecurityAuthorizer.assertPathContained(context.projectRoot, input.filePath)

    let content = input.content
    if (!content && fs.existsSync(fullPath)) {
      content = fs.readFileSync(fullPath, 'utf-8')
    }
    if (!content) return { nodes: [], edges: [] }

    // 1. SQL DDL
    if (relPath.endsWith('.sql')) {
      // Check if it is a migration file
      const isMigration = relPath.includes('migration') || /^\d{3,}_/.test(path.basename(relPath))
      if (isMigration) {
        const migName = path.basename(relPath, '.sql')
        nodes.push({
          id: `migration:${migName}`,
          kind: 'migration',
          name: migName,
          version: migName.split('_')[0] || '1',
          source: 'parsed',
        })
      }

      // CREATE TABLE [IF NOT EXISTS] tableName ( ... )
      // The name may have a schema in front: public.jobs, "public"."jobs"
      const tableRegex = /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:[`"']?\w+[`"']?\s*\.\s*)?([`"']?\w+[`"']?)\s*\(([\s\S]*?)\);/gi
      const statements = content.replace(/--.*$/gm, '')
      let tableMatch: RegExpExecArray | null

      while ((tableMatch = tableRegex.exec(statements)) !== null) {
        const rawTableName = tableMatch[1].replace(/[`"']/g, '')
        const body = tableMatch[2]
        const columns: string[] = []

        const columnLines = body.split('\n')
        for (const line of columnLines) {
          const trimmed = line.trim().replace(/,$/, '')
          if (
            !trimmed ||
            trimmed.toUpperCase().startsWith('PRIMARY KEY') ||
            trimmed.toUpperCase().startsWith('FOREIGN KEY') ||
            /^(?:CONSTRAINT|UNIQUE|CHECK|EXCLUDE)\b/i.test(trimmed)
          ) {
            continue
          }

          const parts = trimmed.split(/\s+/)
          if (parts.length >= 2) {
            const colName = parts[0].replace(/[`"']/g, '')
            const colType = parts[1]
            columns.push(colName)

            const colNode: ColumnNode = {
              id: `column:${rawTableName}.${colName}`,
              kind: 'column',
              table: rawTableName,
              name: colName,
              dataType: colType,
              nullable: !trimmed.toUpperCase().includes('NOT NULL'),
              source: 'parsed',
            }
            nodes.push(colNode)
          }
        }

        const tableNode: TableNode = {
          id: `table:${rawTableName}`,
          kind: 'table',
          name: rawTableName,
          columns,
          source: 'parsed',
        }
        nodes.push(tableNode)

        edges.push({
          from: `file:${relPath}`,
          to: `table:${rawTableName}`,
          kind: 'writes',
          source: 'parsed',
          resolved: true,
          evidence: [createStaticEvidence({ file: relPath, method: 'sql_parser' })],
        })
      }
    }

    // 2. Prisma Schema
    if (relPath.endsWith('.prisma')) {
      const modelRegex = /model\s+([A-Za-z0-9_]+)\s*\{([\s\S]*?)\}/g
      let modelMatch: RegExpExecArray | null

      while ((modelMatch = modelRegex.exec(content)) !== null) {
        const modelName = modelMatch[1]
        const body = modelMatch[2]
        const columns: string[] = []

        for (const line of body.split('\n')) {
          const trimmed = line.trim()
          if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('@@')) continue
          const parts = trimmed.split(/\s+/)
          if (parts.length >= 2) {
            const colName = parts[0]
            const colType = parts[1]
            columns.push(colName)

            nodes.push({
              id: `column:${modelName}.${colName}`,
              kind: 'column',
              table: modelName,
              name: colName,
              dataType: colType,
              source: 'parsed',
            })
          }
        }

        nodes.push({
          id: `table:${modelName}`,
          kind: 'table',
          name: modelName,
          columns,
          source: 'parsed',
        })

        edges.push({
          from: `file:${relPath}`,
          to: `table:${modelName}`,
          kind: 'writes',
          source: 'parsed',
          resolved: true,
          evidence: [createStaticEvidence({ file: relPath, method: 'prisma_parser' })],
        })
      }
    }

    return { nodes, edges, diagnostics: this._diagnostics }
  }

  async validate(context: AdapterContext): Promise<ValidationResult> {
    const issues: ValidationIssue[] = []
    const tables = new Set<string>()

    if (context.store) {
      const allNodes = context.store.getNodes ? context.store.getNodes() : []
      for (const n of allNodes) {
        if (n.kind === 'table') {
          tables.add(n.name.toLowerCase())
          const cols = (n as TableNode).columns
          if (!Array.isArray(cols) || cols.length === 0) {
            issues.push({
              severity: 'warning',
              code: 'DATABASE_EMPTY_TABLE',
              message: `Table "${n.name}" has no parsed columns.`,
            })
          }
        }
      }
      for (const n of allNodes) {
        if (n.kind === 'column' && !tables.has((n as ColumnNode).table.toLowerCase())) {
          issues.push({
            severity: 'error',
            code: 'DATABASE_ORPHAN_COLUMN',
            message: `Column "${(n as ColumnNode).table}.${n.name}" references missing table "${(n as ColumnNode).table}".`,
          })
        }
      }
    }

    return {
      valid: issues.filter((i) => i.severity === 'error').length === 0,
      domain: 'database',
      issues,
      checkedAt: new Date().toISOString(),
    }
  }

  async observe(evidence: RuntimeEvidenceInput, _context: AdapterContext): Promise<ExtractionResult> {
    const nodes: RuntimeObservationNode[] = []
    const edges: Edge[] = []

    const tableName = String(evidence.payload.table || 'database')
    const obsId = `observation:db:${evidence.environment}#${evidence.timestamp}#${tableName}`

    const obsNode: RuntimeObservationNode = {
      id: obsId,
      kind: 'observation',
      traceId: String(evidence.payload.traceId || `obs-db-${Date.now()}`),
      caller: evidence.source || 'db-pool',
      callee: `table:${tableName}`,
      latencyMs: evidence.metrics?.latencyMs ?? 5,
      errorRate: evidence.metrics?.errorRate ?? 0,
      observedAt: evidence.timestamp,
      environment: evidence.environment,
      source: 'runtime',
    }
    nodes.push(obsNode)

    edges.push({
      from: obsId,
      to: `table:${tableName}`,
      kind: 'observed_by',
      source: 'runtime',
      resolved: true,
      evidence: [createObservedEvidence({ environment: evidence.environment, traceId: String(evidence.payload.traceId || 'trace'), file: `table:${tableName}` })],
    })

    return { nodes, edges }
  }
}
