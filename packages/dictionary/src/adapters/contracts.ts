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
import { ApiNode, EndpointNode, SchemaContractNode, RuntimeObservationNode } from '../model/node-types'
import { Edge } from '../model/edge-types'
import { createStaticEvidence, createObservedEvidence } from '../model/evidence'
import { SecurityAuthorizer } from '../security/authorizer'

export class ContractAdapter implements EscAdapter {
  id = 'adapter:contracts'
  version = '1.3.0'
  domain = 'contracts'
  private _diagnostics: string[] = []

  capabilities(): CapabilityLevel[] {
    return ['L0_Discover', 'L1_Parse', 'L2_Resolve', 'L3_Validate', 'L4_Observe']
  }

  diagnostics(): string[] {
    return this._diagnostics
  }

  supports(input: FileDescriptor): SupportDecision {
    const p = input.filePath.toLowerCase()
    if (
      p.includes('openapi') ||
      p.includes('swagger') ||
      p.endsWith('.graphql') ||
      p.endsWith('.gql')
    ) {
      return { supported: true, confidence: 1.0 }
    }
    return { supported: false, confidence: 0 }
  }

  async extract(input: FileDescriptor, context: AdapterContext): Promise<ExtractionResult> {
    this._diagnostics = []
    const nodes: (ApiNode | EndpointNode | SchemaContractNode)[] = []
    const edges: Edge[] = []
    const relPath = input.filePath.replace(/\\/g, '/')
    const fullPath = SecurityAuthorizer.assertPathContained(context.projectRoot, input.filePath)

    let content = input.content
    if (!content && fs.existsSync(fullPath)) {
      content = fs.readFileSync(fullPath, 'utf-8')
    }
    if (!content) return { nodes: [], edges: [] }

    // 1. OpenAPI JSON or YAML
    const isYamlSpec =
      (relPath.endsWith('.yaml') || relPath.endsWith('.yml')) &&
      (relPath.includes('openapi') || relPath.includes('swagger') || /^\s*(?:openapi|swagger):/m.test(content))

    if (isYamlSpec) {
      const titleMatch = content.match(/^\s*title:\s*['"]?([^'"\r\n]+)['"]?/m)
      const versionMatch = content.match(/^\s*version:\s*['"]?([^'"\r\n]+)['"]?/m)
      const apiTitle = titleMatch ? titleMatch[1].trim() : path.basename(relPath)
      const apiVersion = versionMatch ? versionMatch[1].trim() : '1.0.0'
      const apiId = `api:${apiTitle.toLowerCase().replace(/[^a-z0-9_-]/g, '_')}`
      nodes.push({
        id: apiId,
        kind: 'api' as any,
        name: apiTitle,
        version: apiVersion,
        source: 'parsed',
      } as any)

      const lines = content.split(/\r?\n/)
      let currentPath: string | null = null
      let pathIndent = -1
      for (const rawLine of lines) {
        if (!rawLine.trim() || rawLine.trim().startsWith('#')) continue
        const indent = rawLine.match(/^(\s*)/)?.[1].length ?? 0
        const trimmed = rawLine.trim()
        const pathMatch = trimmed.match(/^(\/[^:\s]*):\s*$/)
        if (pathMatch) {
          currentPath = pathMatch[1]
          pathIndent = indent
          continue
        }
        if (currentPath !== null && indent > pathIndent) {
          const methodMatch = trimmed.match(/^(get|post|put|delete|patch|options|head):\s*$/i)
          if (methodMatch) {
            const m = methodMatch[1].toUpperCase()
            const epId = `endpoint:${m}:${currentPath}`
            nodes.push({
              id: epId,
              kind: 'endpoint',
              protocol: 'rest',
              method: m,
              path: currentPath,
              source: 'parsed',
            })
            edges.push({
              from: apiId,
              to: epId,
              kind: 'exposes',
              source: 'parsed',
              resolved: true,
              evidence: [createStaticEvidence({ file: relPath, method: 'openapi_yaml_parser' })],
            })
          }
        } else if (indent <= pathIndent) {
          currentPath = null
        }
      }
    }

    if (relPath.endsWith('.json') && (relPath.includes('openapi') || relPath.includes('swagger') || content.includes('"openapi"') || content.includes('"swagger"'))) {
      try {
        const spec = JSON.parse(content)
        const apiTitle = spec.info?.title ?? path.basename(relPath)
        const apiVersion = spec.info?.version ?? '1.0.0'
        const apiId = `api:${apiTitle.toLowerCase().replace(/[^a-z0-9_-]/g, '_')}`

        nodes.push({
          id: apiId,
          kind: 'api' as any,
          name: apiTitle,
          version: apiVersion,
          source: 'parsed',
        } as any)

        if (spec.paths) {
          for (const [routePath, methods] of Object.entries(spec.paths)) {
            for (const [method, op] of Object.entries(methods as Record<string, any>)) {
              if (['get', 'post', 'put', 'delete', 'patch', 'options', 'head'].includes(method.toLowerCase())) {
                const epId = `endpoint:${method.toUpperCase()}:${routePath}`
                const endpointNode: EndpointNode = {
                  id: epId,
                  kind: 'endpoint',
                  protocol: 'rest',
                  method: method.toUpperCase(),
                  path: routePath,
                  authScheme: op.security ? 'bearer' : undefined,
                  source: 'parsed',
                }
                nodes.push(endpointNode)

                edges.push({
                  from: apiId,
                  to: epId,
                  kind: 'exposes',
                  source: 'parsed',
                  resolved: true,
                  evidence: [createStaticEvidence({ file: relPath, method: 'openapi_parser' })],
                })
              }
            }
          }
        }

        // Schemas in components
        if (spec.components?.schemas) {
          for (const [schemaName, schemaDef] of Object.entries(spec.components.schemas)) {
            const schemaId = `schema_contract:${schemaName}`
            nodes.push({
              id: schemaId,
              kind: 'request_schema',
              name: schemaName,
              schemaType: 'openapi',
              rawDefinition: JSON.stringify(schemaDef),
              source: 'parsed',
            })
          }
        }
      } catch (err) {
        this._diagnostics.push(`Failed to parse OpenAPI JSON at ${relPath}: ${String(err)}`)
      }
    }

    // 2. GraphQL Schema
    if (relPath.endsWith('.graphql') || relPath.endsWith('.gql')) {
      const typeMatches = content.matchAll(/type\s+([A-Za-z0-9_]+)\s*\{/g)
      for (const tm of typeMatches) {
        const typeName = tm[1]
        nodes.push({
          id: `schema_contract:${typeName}`,
          kind: 'schema',
          name: typeName,
          schemaType: 'graphql',
          source: 'parsed',
        })
      }

      // Extract Query/Mutation fields as endpoints
      const queryBlock = content.match(/type\s+(Query|Mutation)\s*\{([^}]+)\}/)
      if (queryBlock) {
        const protocolKind = queryBlock[1].toLowerCase()
        const fields = queryBlock[2].split('\n')
        for (const f of fields) {
          const fieldMatch = f.trim().match(/^([A-Za-z0-9_]+)\s*\(/)
          if (fieldMatch) {
            const opName = fieldMatch[1]
            nodes.push({
              id: `endpoint:GRAPHQL:${protocolKind}/${opName}`,
              kind: 'endpoint',
              protocol: 'graphql',
              method: protocolKind.toUpperCase(),
              path: `/${opName}`,
              source: 'parsed',
            })
          }
        }
      }
    }

    return { nodes, edges, diagnostics: this._diagnostics }
  }

  async validate(context: AdapterContext): Promise<ValidationResult> {
    const issues: ValidationIssue[] = []
    if (context.store?.getNodes) {
      const nodes = context.store.getNodes()
      const endpoints = nodes.filter((n: any) => n.kind === 'endpoint')
      const schemas = nodes.filter((n: any) => n.kind === 'schema' || n.kind === 'request_schema')
      if (endpoints.length > 0 && schemas.length === 0) {
        issues.push({
          severity: 'warning',
          code: 'CONTRACT_MISSING_SCHEMAS',
          message: `Found ${endpoints.length} contract endpoint(s) without associated request/response schema definitions.`,
        })
      }
    }
    return {
      valid: issues.filter((i) => i.severity === 'error').length === 0,
      domain: 'contracts',
      issues,
      checkedAt: new Date().toISOString(),
    }
  }

  async observe(evidence: RuntimeEvidenceInput, _context: AdapterContext): Promise<ExtractionResult> {
    const nodes: RuntimeObservationNode[] = []
    const edges: Edge[] = []

    const method = String(evidence.payload.method || 'GET').toUpperCase()
    const routePath = String(evidence.payload.path || '/')
    const endpointId = `endpoint:${method}:${routePath}`
    const obsId = `observation:http:${method}:${routePath}#${evidence.timestamp}`

    const obsNode: RuntimeObservationNode = {
      id: obsId,
      kind: 'observation',
      traceId: String(evidence.payload.traceId || `obs-http-${Date.now()}`),
      caller: String(evidence.payload.caller || 'client'),
      callee: endpointId,
      latencyMs: evidence.metrics?.latencyMs ?? 20,
      statusCode: Number(evidence.payload.statusCode ?? 200),
      errorRate: Number(evidence.payload.statusCode ?? 200) >= 400 ? 1 : 0,
      observedAt: evidence.timestamp,
      environment: evidence.environment,
      source: 'runtime',
    }
    nodes.push(obsNode)

    edges.push({
      from: obsId,
      to: endpointId,
      kind: 'observed_by',
      source: 'runtime',
      resolved: true,
      evidence: [createObservedEvidence({ environment: evidence.environment, traceId: String(evidence.payload.traceId || 'trace'), file: endpointId })],
    })

    return { nodes, edges }
  }
}
