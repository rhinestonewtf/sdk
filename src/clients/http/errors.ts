type ErrorCode =
  | 'VALIDATION_ERROR'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'CONFLICT'
  | 'TOO_MANY_REQUESTS'
  | 'INTERNAL_ERROR'

interface ErrorDetail {
  message: string
  context?: Record<string, unknown>
}

interface BaseErrorParams {
  message: string
  traceId?: string
  statusCode?: number
}

class OrchestratorError extends Error {
  readonly code: ErrorCode | 'UNKNOWN'
  readonly traceId: string
  readonly statusCode?: number

  constructor(params: BaseErrorParams & { code?: ErrorCode | 'UNKNOWN' }) {
    super(params.message)
    this.code = params.code ?? 'UNKNOWN'
    this.traceId = params.traceId ?? ''
    this.statusCode = params.statusCode
  }
}

class ValidationError extends OrchestratorError {
  readonly issues: ErrorDetail[]

  constructor(params: BaseErrorParams & { issues?: ErrorDetail[] }) {
    super({ ...params, code: 'VALIDATION_ERROR' })
    this.issues = params.issues ?? []
  }
}

class UnauthorizedError extends OrchestratorError {
  constructor(params: BaseErrorParams) {
    super({ ...params, code: 'UNAUTHORIZED' })
  }
}

class ForbiddenError extends OrchestratorError {
  constructor(params: BaseErrorParams) {
    super({ ...params, code: 'FORBIDDEN' })
  }
}

class ConflictError extends OrchestratorError {
  readonly details: ErrorDetail[]

  constructor(params: BaseErrorParams & { details?: ErrorDetail[] }) {
    super({ ...params, code: 'CONFLICT' })
    this.details = params.details ?? []
  }
}

class RateLimitedError extends OrchestratorError {
  readonly retryAfter?: string

  constructor(params: BaseErrorParams & { retryAfter?: string }) {
    super({ ...params, code: 'TOO_MANY_REQUESTS' })
    this.retryAfter = params.retryAfter
  }
}

class InternalServerError extends OrchestratorError {
  constructor(params: BaseErrorParams) {
    super({ ...params, code: 'INTERNAL_ERROR' })
  }
}

function isOrchestratorError(error: unknown): error is OrchestratorError {
  return error instanceof OrchestratorError
}

/** Check for an internal server error. Never retry a stored `submission_failed` intent. */
export function isRetryable(error: unknown): boolean {
  return error instanceof InternalServerError
}

function isRateLimited(error: unknown): error is RateLimitedError {
  return error instanceof RateLimitedError
}

function isValidationError(error: unknown): error is ValidationError {
  return error instanceof ValidationError
}

function isAuthError(
  error: unknown,
): error is UnauthorizedError | ForbiddenError {
  return error instanceof UnauthorizedError || error instanceof ForbiddenError
}

export type { BaseErrorParams, ErrorDetail }
export {
  isOrchestratorError,
  isAuthError,
  isValidationError,
  isRateLimited,
  OrchestratorError,
  ValidationError,
  UnauthorizedError,
  ForbiddenError,
  ConflictError,
  RateLimitedError,
  InternalServerError,
}
