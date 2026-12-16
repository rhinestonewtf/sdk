import {
  ConflictError,
  ForbiddenError,
  InternalServerError,
  OrchestratorError,
  RateLimitedError,
  UnauthorizedError,
  ValidationError,
} from '../orchestrator/errors'
import type { OrchestratorErrorResponse } from '../orchestrator/fetch'
import type { WireErrorCode, WireErrorEnvelope } from './wire'

interface ErrorParams {
  readonly message: string
  readonly traceId?: string
  readonly statusCode?: number
}

export type IntentRejectionReason = Extract<
  WireErrorCode,
  | 'invalid_request'
  | 'unsupported_media_type'
  | 'calls_empty'
  | 'instructions_empty'
  | 'depends_on_not_supported'
  | 'unsupported_chain'
>

/** Orchestrator-v2 refused the intent without storing it; `reason` names the check. */
export class IntentRejectedError extends ValidationError {
  readonly reason: IntentRejectionReason

  constructor(params: ErrorParams & { reason: IntentRejectionReason }) {
    super(params)
    this.reason = params.reason
  }
}

/** Orchestrator-v2 already holds an intent with this ID; it was submitted before. */
export class IntentIdConflictError extends ConflictError {}

/**
 * Orchestrator-v2 stored the intent but could not forward it. The intent can
 * still execute until it expires, and resending the same ID conflicts.
 */
export class IntentSubmissionFailedError extends OrchestratorError {
  constructor(params: ErrorParams) {
    super({ ...params, code: 'INTERNAL_ERROR' })
  }
}

/** Check for an intent orchestrator-v2 refused without storing it. */
export function isIntentRejectedError(
  error: unknown,
): error is IntentRejectedError {
  return error instanceof IntentRejectedError
}

/** Check for an intent ID orchestrator-v2 already holds. */
export function isIntentIdConflictError(
  error: unknown,
): error is IntentIdConflictError {
  return error instanceof IntentIdConflictError
}

/** Check for an intent orchestrator-v2 stored but could not forward. */
export function isIntentSubmissionFailedError(
  error: unknown,
): error is IntentSubmissionFailedError {
  return error instanceof IntentSubmissionFailedError
}

export function parseOrchestratorV2Error(
  response: OrchestratorErrorResponse,
): OrchestratorError {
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
