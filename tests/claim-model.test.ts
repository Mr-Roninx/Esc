import { describe, it, expect } from 'vitest'
import { createParsedClaim, createDeclaredClaim, createInferredClaim, validateClaimRecord, ErrorTaxonomy } from '../packages/dictionary/src'

describe('Canonical Claim Model & Error Taxonomy (v1.3 § 6, App. A)', () => {
  it('creates and validates parsed, declared, and inferred claims', () => {
    const parsedClaim = createParsedClaim({
      subjectId: 'symbol:src/auth/login.ts#login',
      predicate: 'authenticates_user',
      value: true,
      evidenceIds: ['evidence:ast-login-01'],
      environment: 'production',
    })

    expect(parsedClaim.schema_version).toBe('1.3.0')
    expect(parsedClaim.record_type).toBe('claim')
    expect(parsedClaim.provenance).toBe('parsed')
    expect(parsedClaim.attribution).toBe('tool_verified')
    expect(parsedClaim.verification).toBe('source_verified')
    expect(parsedClaim.freshness).toBe('fresh')
    expect(validateClaimRecord(parsedClaim)).toHaveLength(0)

    const declaredClaim = createDeclaredClaim({
      subjectId: 'rule:no-db-in-ui',
      predicate: 'enforced',
      value: true,
    })
    expect(declaredClaim.provenance).toBe('declared')
    expect(declaredClaim.attribution).toBe('human_declared')
    expect(declaredClaim.verification).toBe('reviewed')
    expect(validateClaimRecord(declaredClaim)).toHaveLength(0)

    const inferredClaim = createInferredClaim({
      subjectId: 'flow:login_redirect',
      predicate: 'user_journey',
      value: 'User logs in and redirects to dashboard',
      attribution: 'agent_reported',
      confidence: 0.85,
    })
    expect(inferredClaim.provenance).toBe('inferred')
    expect(inferredClaim.attribution).toBe('agent_reported')
    expect(inferredClaim.verification).toBe('inferred')
    expect(validateClaimRecord(inferredClaim)).toHaveLength(0)
  })

  it('rejects invalid claim records missing mandatory fields', () => {
    const invalid: any = {
      schema_version: '1.2.0',
      record_type: 'not_claim',
      id: '',
      subject_id: '',
      predicate: '',
    }
    const errors = validateClaimRecord(invalid)
    expect(errors.length).toBeGreaterThanOrEqual(4)
  })

  it('formats standardized error responses according to v1.3 Appendix A.3', () => {
    const err = ErrorTaxonomy.revisionConflict(41, 42, ['file:src/auth/login.ts'])
    const response = err.toResponse('req:test-123')

    expect(response.schema_version).toBe('1.3.0')
    expect(response.request_id).toBe('req:test-123')
    expect(response.error.code).toBe('REVISION_CONFLICT')
    expect(response.error.retryable).toBe(true)
    expect(response.error.details?.expected_revision).toBe(41)
    expect(response.error.details?.current_revision).toBe(42)

    const superseded = ErrorTaxonomy.assessmentSuperseded('sha256:current-head')
    expect(superseded.code).toBe('ASSESSMENT_SUPERSEDED')
    expect(superseded.retryable).toBe(false)
  })
})
