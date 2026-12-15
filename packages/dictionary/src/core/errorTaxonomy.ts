import {
  UserError,
  ConfigError,
  ParseError,
  StoreError,
  ProviderError,
  PermissionError,
} from './types'

export type ErrorCode =
  | 'INVALID_ARGUMENT'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'AMBIGUOUS_TARGET'
  | 'REVISION_CONFLICT'
  | 'IDEMPOTENCY_MISMATCH'
  | 'STALE_EVIDENCE'
  | 'BUDGET_TOO_SMALL'
  | 'INCOMPLETE_ANALYSIS'
  | 'UNSUPPORTED_CAPABILITY'
  | 'VALIDATION_FAILED'
  | 'UNSUPPORTED_FILESYSTEM'
  | 'RECOVERY_REQUIRED'
  | 'INTERNAL_ERROR'
  | 'SYNC_DISABLED'
  | 'NOT_READY'
  | 'AGENT_UNAVAILABLE'
  | 'CONSENT_REQUIRED'
  | 'ASSESSMENT_SUPERSEDED'
  | 'ILLEGAL_TASK_TRANSITION'
  | 'INVALID_CONTRACT'
  | 'SECURITY_VIOLATION'

export interface StandardErrorResponse {
  schema_version: '1.3.0'
  error: {
    code: ErrorCode
    message: string
    retryable: boolean
    details?: Record<string, unknown>
  }
  request_id?: string
}

export class EscError extends Error {
  readonly code: ErrorCode
  readonly retryable: boolean
  readonly details?: Record<string, unknown>

  constructor(code: ErrorCode, message: string, retryable: boolean = false, details?: Record<string, unknown>) {
    super(`[${code}] ${message}`)
    this.name = 'EscError'
    this.code = code
    this.retryable = retryable
    this.details = details
  }

  toResponse(requestId?: string): StandardErrorResponse {
    return {
      schema_version: '1.3.0',
      error: {
        code: this.code,
        message: this.message,
        retryable: this.retryable,
        details: this.details,
      },
      request_id: requestId,
    }
  }
}

export class ErrorTaxonomy {
  static user(message: string): UserError {
    return new UserError(message)
  }

  static config(message: string): ConfigError {
    return new ConfigError(message)
  }

  static parse(message: string): ParseError {
    return new ParseError(message)
  }

  static store(message: string): StoreError {
    return new StoreError(message)
  }

  static provider(message: string): ProviderError {
    return new ProviderError(message)
  }

  static permission(message: string): PermissionError {
    return new PermissionError(message)
  }

  static revisionConflict(expected: number, current: number, conflictingIds?: string[]): EscError {
    return new EscError(
      'REVISION_CONFLICT',
      `Expected revision ${expected} but the project is now at revision ${current}.`,
      true,
      { expected_revision: expected, current_revision: current, conflicting_entity_ids: conflictingIds }
    )
  }

  static idempotencyMismatch(opId: string): EscError {
    return new EscError(
      'IDEMPOTENCY_MISMATCH',
      `Operation ID ${opId} was previously used with a different payload.`,
      false,
      { operation_id: opId }
    )
  }

  static assessmentSuperseded(currentFingerprint: string): EscError {
    return new EscError(
      'ASSESSMENT_SUPERSEDED',
      'Source changed since the assessment request; no semantic claim was committed.',
      false,
      { current_source_fingerprint: currentFingerprint }
    )
  }

  static agentUnavailable(reason: string = 'No matching active agent session'): EscError {
    return new EscError('AGENT_UNAVAILABLE', reason, true)
  }

  static consentRequired(message: string): EscError {
    return new EscError('CONSENT_REQUIRED', message, false)
  }

  static illegalTaskTransition(from: string, to: string, action: string): EscError {
    return new EscError(
      'ILLEGAL_TASK_TRANSITION',
      `Cannot transition task from '${from}' to '${to}' via action '${action}'`,
      false,
      { from, to, action }
    )
  }

  static validationFailed(message: string, details?: Record<string, unknown>): EscError {
    return new EscError('VALIDATION_FAILED', message, false, details)
  }

  static invalidContract(message: string, details?: Record<string, unknown>): EscError {
    return new EscError('INVALID_CONTRACT', message, false, details)
  }

  static securityViolation(message: string, details?: Record<string, unknown>): EscError {
    return new EscError('SECURITY_VIOLATION', message, false, details)
  }

  static notFound(entityType: string, id: string): EscError {
    return new EscError('NOT_FOUND', `${entityType} '${id}' not found`, false, {
      entity_type: entityType,
      id,
    })
  }
}
