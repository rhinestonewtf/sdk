type ErrorCode =
  | 'VALIDATION_ERROR'
  | 'INSUFFICIENT_LIQUIDITY'
  | 'NOT_FOUND'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'KEY_SCOPE_DENIED'
  | 'CONFLICT'
  | 'UNPROCESSABLE_CONTENT'
  | 'TOO_MANY_REQUESTS'
  | 'SETTLEMENT_QUOTE_ERROR'
  | 'SETTLEMENT_EXECUTION_ERROR'
  | 'SIMULATION_FAILED'
  | 'EXTERNAL_SERVICE_TIMEOUT'
  | 'RELAYER_MARKET_UNAVAILABLE'
  | 'INTERNAL_ERROR'

interface ValidationIssue {
  message: string
  context?: Record<string, unknown>
}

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
  readonly issues: ValidationIssue[]

  constructor(params: BaseErrorParams & { issues?: ValidationIssue[] }) {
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
  constructor(params: BaseErrorParams & { code?: ErrorCode }) {
    super({ ...params, code: params.code ?? 'FORBIDDEN' })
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

// Transport-level error codes that escape `fetch` as raw errors rather than
// typed HTTP envelopes. Spans Node/undici and common system codes.
const CONNECTION_ERROR_CODES = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ECONNABORTED',
  'ETIMEDOUT',
  'EPIPE',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'UND_ERR_SOCKET',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
])

const CONNECTION_ERROR_MESSAGES = [
  'socket connection was closed', // Bun
  'fetch failed', // undici/Node (the coded cause is matched separately)
  'failed to fetch', // Chrome/Edge
  'networkerror when attempting to fetch', // Firefox
  'network request failed',
  'connection closed',
  'connection reset',
]

/**
 * Detects transport-level failures (connection reset, socket closed, DNS, TLS)
 * that `fetch` rejects with instead of returning an HTTP response. Unlike HTTP
 * errors — which the client converts into typed {@link OrchestratorError}s —
 * these carry no status and bubble up untyped, so {@link isRetryable} misses
 * them. They are safe to retry for idempotent reads (e.g. intent-status
 * polling). We match by `code` and message across the cause chain — never by
 * error type: `fetch` rejects network failures as `TypeError`, but `TypeError`
 * is also thrown for logic bugs, bad URLs, and response-decoding errors that
 * must NOT be retried (`waitForExecution` has no SDK-side deadline). Runtimes
 * differ (Bun throws a plain `Error` with a socket message; undici/Node a
 * `TypeError` with a coded `cause`), hence both signals. Caller-initiated
 * aborts are excluded so deadlines/cancellation still propagate.
 */
function isConnectionError(error: unknown): boolean {
  // HTTP-status errors are already typed and classified elsewhere.
  if (isOrchestratorError(error)) {
    return false
  }
  // Caller cancellation / deadline must propagate, not retry.
  if (error instanceof Error && error.name === 'AbortError') {
    return false
  }
  // Walk the `cause` chain; `seen` guards against cyclic causes looping forever.
  const seen = new Set<unknown>()
  let current: unknown = error
  while (current != null && !seen.has(current)) {
    seen.add(current)
    const code = (current as { code?: unknown }).code
    if (typeof code === 'string' && CONNECTION_ERROR_CODES.has(code)) {
      return true
    }
    const message =
      current instanceof Error ? current.message.toLowerCase() : ''
    if (CONNECTION_ERROR_MESSAGES.some((m) => message.includes(m))) {
      return true
    }
    current = (current as { cause?: unknown }).cause
  }
  return false
}

export type { BaseErrorParams, ErrorCode, ErrorDetail, ValidationIssue }
export {
  isOrchestratorError,
  isConnectionError,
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
