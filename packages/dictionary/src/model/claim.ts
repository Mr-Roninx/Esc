import { ProvenanceClass } from './evidence'

export type Freshness =
  | 'fresh'
  | 'stale'
  | 'unverified'
  | 'expired'
  | 'conflicting'
  | 'orphan'
  | 'parse_error'
  | 'quarantined'

export type ClaimVerification =
  | 'source_verified'
  | 'reviewed'
  | 'inferred'
  | 'unverified'

export interface ClaimRecord {
  schema_version: '1.3.0'
  record_type: 'claim'
  id: string
  subject_id: string
  predicate: string
  value?: unknown
  provenance: ProvenanceClass
  attribution?: 'agent_reported' | 'human_declared' | 'tool_verified'
  verification: ClaimVerification
  freshness: Freshness
  evidence_ids: string[]
  confidence?: number | null
  environment?: string
  valid_from?: string
  valid_to?: string | null
  observed_at?: string
}

export function createParsedClaim(params: {
  id?: string
  subjectId: string
  predicate: string
  value?: unknown
  evidenceIds: string[]
  environment?: string
}): ClaimRecord {
  const id = params.id ?? `claim:${params.subjectId.replace(/[^a-zA-Z0-9_-]/g, '_')}:${params.predicate}`
  return {
    schema_version: '1.3.0',
    record_type: 'claim',
    id,
    subject_id: params.subjectId,
    predicate: params.predicate,
    value: params.value ?? true,
    provenance: 'parsed',
    attribution: 'tool_verified',
    verification: 'source_verified',
    freshness: 'fresh',
    evidence_ids: params.evidenceIds,
    confidence: 1.0,
    environment: params.environment,
    valid_from: new Date().toISOString(),
  }
}

export function createDeclaredClaim(params: {
  id?: string
  subjectId: string
  predicate: string
  value?: unknown
  evidenceIds?: string[]
  environment?: string
}): ClaimRecord {
  const id = params.id ?? `claim:${params.subjectId.replace(/[^a-zA-Z0-9_-]/g, '_')}:${params.predicate}`
  return {
    schema_version: '1.3.0',
    record_type: 'claim',
    id,
    subject_id: params.subjectId,
    predicate: params.predicate,
    value: params.value ?? true,
    provenance: 'declared',
    attribution: 'human_declared',
    verification: 'reviewed',
    freshness: 'fresh',
    evidence_ids: params.evidenceIds ?? [],
    confidence: 1.0,
    environment: params.environment,
    valid_from: new Date().toISOString(),
  }
}

export function createInferredClaim(params: {
  id?: string
  subjectId: string
  predicate: string
  value?: unknown
  evidenceIds?: string[]
  attribution?: 'agent_reported' | 'tool_verified'
  confidence?: number
  environment?: string
  validFrom?: string
}): ClaimRecord {
  const id = params.id ?? `claim:${params.subjectId.replace(/[^a-zA-Z0-9_-]/g, '_')}:${params.predicate}`
  return {
    schema_version: '1.3.0',
    record_type: 'claim',
    id,
    subject_id: params.subjectId,
    predicate: params.predicate,
    value: params.value,
    provenance: 'inferred',
    attribution: params.attribution ?? 'agent_reported',
    verification: 'inferred',
    freshness: 'fresh',
    evidence_ids: params.evidenceIds ?? [],
    confidence: params.confidence ?? 0.8,
    environment: params.environment,
    valid_from: params.validFrom ?? new Date().toISOString(),
  }
}

export function validateClaimRecord(claim: ClaimRecord): string[] {
  const errors: string[] = []
  if (claim.schema_version !== '1.3.0') {
    errors.push(`Invalid claim schema_version: ${claim.schema_version}`)
  }
  if (claim.record_type !== 'claim') {
    errors.push(`Invalid record_type: ${claim.record_type}`)
  }
  if (!claim.id || typeof claim.id !== 'string') {
    errors.push('Claim requires a valid id string')
  }
  if (!claim.subject_id || typeof claim.subject_id !== 'string') {
    errors.push('Claim requires a valid subject_id')
  }
  if (!claim.predicate || typeof claim.predicate !== 'string') {
    errors.push('Claim requires a valid predicate')
  }
  if (!claim.provenance) {
    errors.push('Claim requires a provenance class')
  }
  if (!claim.verification) {
    errors.push('Claim requires a verification status')
  }
  if (!claim.freshness) {
    errors.push('Claim requires a freshness state')
  }
  if (!Array.isArray(claim.evidence_ids)) {
    errors.push('Claim evidence_ids must be an array')
  }
  return errors
}
