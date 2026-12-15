import {
  ConflictError,
  ForbiddenError,
  InternalServerError,
  OrchestratorError,
  RateLimitedError,
  UnauthorizedError,
  ValidationError,
} from '../orchestrator/errors'
import type { WireErrorCode, WireErrorEnvelope } from './wire'

interface ErrorParams {
  readonly message: string
  readonly traceId?: string
  readonly statusCode?: number
}

/** Why orchestrator-v2 refused an intent before storing it. */
export type IntentRejectionReason = Extract<
  WireErrorCode,
  | 'invalid_request'
  | 'unsupported_media_type'
  | 'calls_empty'
  | 'instructions_empty'
  | 'depends_on_not_supported'
  | 'unsupported_chain'
>

/**
 * orchestrator-v2 refused the intent before storing it: a body it cannot read
 * (`invalid_request`, `unsupported_media_type`) or one that breaks a rule
 * (`calls_empty`, `instructions_empty`, `depends_on_not_supported`,
 * `unsupported_chain`). Nothing ran and the intent id is still free.
 */
export class IntentRejectedError extends ValidationError {
  readonly reason: IntentRejectionReason

  constructor(params: ErrorParams & { reason: IntentRejectionReason }) {
    super(params)
    this.reason = params.reason
  }
}

/**
 * An intent with this id already exists, whatever its body. It may have run
 * or still be running.
 */
export class IntentIdConflictError extends ConflictError {}

/**
 * orchestrator-v2 stored the intent but could not submit it, and does not
 * retry. Its id is used up, so resending it is a conflict. Not an
 * `InternalServerError`, so `isRetryable` is `false`.
 */
export class IntentSubmissionFailedError extends OrchestratorError {
  constructor(params: ErrorParams) {
    super({ ...params, code: 'INTERNAL_ERROR' })
  }
}

/** Maps a non-2xx response; an unknown code falls back on its status. */
export function parseOrchestratorV2Error(response: {
  readonly status: number
  readonly body: unknown
  readonly traceId?: string
  readonly retryAfter?: string
}): OrchestratorError {
  const envelope = (
    response.body && typeof response.body === 'object' ? response.body : {}
  ) as Partial<WireErrorEnvelope>
  const base = {
    message:
      typeof envelope.message === 'string'
        ? envelope.message
        : `orchestrator-v2 request failed with status ${response.status}`,
    traceId: response.traceId ?? '',
    statusCode: response.status,
  }
  const code = envelope.code as WireErrorCode | undefined
  switch (code) {
    case 'invalid_request':
    case 'unsupported_media_type':
    case 'calls_empty':
    case 'instructions_empty':
    case 'depends_on_not_supported':
    case 'unsupported_chain':
      return new IntentRejectedError({ ...base, reason: code })
    case 'intent_id_conflict':
      return new IntentIdConflictError(base)
    case 'submission_failed':
      return new IntentSubmissionFailedError(base)
    case 'internal_error':
      return new InternalServerError(base)
  }
  // The edge answers these before the service sees the request.
  switch (response.status) {
    case 401:
      return new UnauthorizedError(base)
    case 403:
      return new ForbiddenError(base)
    case 429:
      return new RateLimitedError({ ...base, retryAfter: response.retryAfter })
    default:
      return new OrchestratorError({ ...base, code: 'UNKNOWN' })
  }
}
