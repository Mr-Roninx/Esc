export type ProvenanceClass = 'parsed' | 'runtime' | 'test' | 'inferred' | 'declared' | 'derived' | 'deployed' | 'observed'

export type VerificationStatus = 'source_verified' | 'unverified' | 'stale' | 'failed'

export type EvidenceKind = 'static' | 'runtime' | 'test' | 'declared'

export type RealityLayer = 'declared' | 'deployed' | 'observed'

export interface EvidenceItem {
  id?: string
  kind: EvidenceKind
  method?: string
  file: string
  line_start?: number
  line_end?: number
  content_hash?: string
  parser?: string
  confidence?: number | null
  provenance: ProvenanceClass
  verification?: VerificationStatus
  observed_at_revision?: number | string
  realityLayer?: RealityLayer
  environment?: string
  validity?: { from: string; to?: string | null }
  metadata?: Record<string, any>
}

export interface EdgeEvidenceEnvelope {
  id: string
  source: string
  target: string
  type: string
  evidence: EvidenceItem[]
  provenance: ProvenanceClass
  confidence?: number | null
  verification: VerificationStatus
  observed_at_revision?: number | string
}

export function createStaticEvidence(params: {
  file: string
  lineStart?: number
  lineEnd?: number
  contentHash?: string
  parser?: string
  method?: string
}): EvidenceItem {
  return {
    kind: 'static',
    method: params.method ?? 'ast',
    file: params.file,
    line_start: params.lineStart,
    line_end: params.lineEnd,
    content_hash: params.contentHash,
    parser: params.parser ?? 'typescript',
    provenance: 'parsed',
    verification: 'source_verified',
    confidence: 1.0,
  }
}

export function createTestEvidence(params: {
  file: string
  testName?: string
  lineStart?: number
  lineEnd?: number
  passed?: boolean
}): EvidenceItem {
  return {
    kind: 'test',
    method: 'test_runner',
    file: params.file,
    line_start: params.lineStart,
    line_end: params.lineEnd,
    parser: 'test_framework',
    provenance: 'test',
    verification: params.passed === false ? 'failed' : 'source_verified',
    confidence: 1.0,
  }
}

export function createRuntimeEvidence(params: {
  traceId: string
  caller: string
  callee: string
  environment?: string
}): EvidenceItem {
  return {
    id: params.traceId,
    kind: 'runtime',
    method: 'trace',
    file: params.caller,
    parser: 'runtime_agent',
    provenance: 'runtime',
    verification: 'source_verified',
    confidence: 1.0,
  }
}

export function createInferredEvidence(params: {
  file: string
  reason?: string
  confidence?: number
}): EvidenceItem {
  return {
    kind: 'static',
    method: 'heuristic',
    file: params.file,
    provenance: 'inferred',
    verification: 'unverified',
    confidence: params.confidence ?? 0.8,
  }
}

export function createDeclaredEvidence(params: {
  file: string
  author?: string
  note?: string
  environment?: string
}): EvidenceItem {
  return {
    kind: 'declared',
    method: 'human_declaration',
    file: params.file,
    provenance: 'declared',
    realityLayer: 'declared',
    verification: 'source_verified',
    confidence: 1.0,
    environment: params.environment ?? 'all',
  }
}

export function createDeployedEvidence(params: {
  environment: string
  artifactDigest?: string
  releaseId?: string
  file?: string
}): EvidenceItem {
  return {
    id: params.releaseId,
    kind: 'runtime',
    method: 'control_plane',
    file: params.file ?? `deployment:${params.environment}`,
    content_hash: params.artifactDigest,
    provenance: 'deployed' as any,
    realityLayer: 'deployed',
    verification: 'source_verified',
    confidence: 1.0,
    environment: params.environment,
  }
}

export function createObservedEvidence(params: {
  environment: string
  traceId?: string
  metricName?: string
  file?: string
}): EvidenceItem {
  return {
    id: params.traceId,
    kind: 'runtime',
    method: 'telemetry_span',
    file: params.file ?? `trace:${params.traceId ?? 'observed'}`,
    provenance: 'observed' as any,
    realityLayer: 'observed',
    verification: 'source_verified',
    confidence: 1.0,
    environment: params.environment,
  }
}

export function validateEvidenceItem(item: EvidenceItem): string[] {
  const errors: string[] = []
  if (!item.file || typeof item.file !== 'string') {
    errors.push('Evidence item requires a valid file string')
  }
  if (!item.kind) {
    errors.push('Evidence item requires a valid kind')
  }
  if (!item.provenance) {
    errors.push('Evidence item requires a valid provenance class')
  }
  if (item.confidence !== undefined && item.confidence !== null) {
    if (item.confidence < 0 || item.confidence > 1) {
      errors.push('Confidence must be between 0.0 and 1.0')
    }
  }
  return errors
}
