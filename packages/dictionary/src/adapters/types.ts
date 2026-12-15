import { Node } from '../model/node-types'
import { Edge } from '../model/edge-types'

export type CapabilityLevel =
  | 'L0_Discover'
  | 'L1_Parse'
  | 'L2_Resolve'
  | 'L3_Validate'
  | 'L4_Observe'

export interface FileDescriptor {
  filePath: string
  extension: string
  size?: number
  content?: string
}

export interface ValidationIssue {
  severity: 'error' | 'warning' | 'info'
  code: string
  message: string
  targetId?: string
  file?: string
  line?: number
}

export interface ValidationResult {
  valid: boolean
  domain: string
  issues: ValidationIssue[]
  checkedAt: string
}

export interface RuntimeEvidenceInput {
  domain: string
  environment: 'production' | 'staging' | 'development' | 'local'
  timestamp: string
  source: string
  metrics?: Record<string, number>
  payload: Record<string, any>
}

export interface SupportDecision {
  supported: boolean
  confidence: number
  reason?: string
}

export interface AdapterContext {
  projectRoot: string
  store?: any
  options?: Record<string, any>
}

export interface ExtractionResult {
  nodes: Node[]
  edges: Edge[]
  diagnostics?: string[]
  fileImports?: string[]
  fileExports?: Array<{ name: string; kind: 'function' | 'class' | 'interface' | 'type' | 'variable'; signature: string }>
  authSignals?: Array<{ type: string; name: string; line: number; authLevel: string }>
  uiComponents?: any[]
}

export interface EscAdapter {
  id: string
  version: string
  domain: string
  supports(input: FileDescriptor): SupportDecision
  extract(input: FileDescriptor, context: AdapterContext): Promise<ExtractionResult>
  capabilities(): CapabilityLevel[]
  diagnostics(): string[]
  validate?(context: AdapterContext): Promise<ValidationResult>
  observe?(evidence: RuntimeEvidenceInput, context: AdapterContext): Promise<ExtractionResult>
}
