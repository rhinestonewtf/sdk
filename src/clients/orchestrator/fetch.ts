import { type ErrorEnvelope, parseErrorEnvelope } from './errors'

export type FetchPort = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>

/** A non-2xx response, as handed to the protocol's error mapper. */
export interface OrchestratorErrorResponse {
  readonly status: number
  /** The parsed JSON body; `undefined` when the body is not JSON. */
  readonly body: unknown
  /** The `x-trace-id` response header, when present. */
  readonly traceId?: string
  readonly retryAfter?: string
}

export function resolveOrchestratorUrl(baseUrl: string, path: string): string {
  const base = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`
  return new URL(path, base).toString()
}

export async function fetchOrchestratorJson(input: {
  readonly fetch: FetchPort
  readonly url: string
  readonly init?: RequestInit
  readonly toError: (response: OrchestratorErrorResponse) => Error
}): Promise<unknown> {
  // Transport-level failures reject here and bubble up raw so `isConnectionError`
  // can classify them for retry; only HTTP responses become typed errors.
  const response = await input.fetch(input.url, input.init)
  const traceId = response.headers.get('x-trace-id') ?? undefined
  if (!response.ok) {
    let body: unknown
    try {
      body = await response.json()
    } catch {
      body = undefined
    }
    const retryAfter = response.headers.get('retry-after') ?? undefined
    throw input.toError({
      status: response.status,
      body,
      ...(traceId === undefined ? {} : { traceId }),
      ...(retryAfter === undefined ? {} : { retryAfter }),
    })
  }
  const body = await response.json()
  if (body && typeof body === 'object' && !Array.isArray(body)) {
    return {
      ...(body as Record<string, unknown>),
      ...(traceId ? { traceId } : {}),
    }
  }
  return body
}

/** Maps a v1 error envelope; a body that is not one reads as `INTERNAL_ERROR`. */
export function toOrchestratorError(response: OrchestratorErrorResponse) {
  const body = (
    response.body && typeof response.body === 'object' ? response.body : {}
  ) as {
    code?: string
    message?: string
    traceId?: string
    details?: unknown
  }
  const envelope = {
    code: body.code ?? 'INTERNAL_ERROR',
    message:
      body.message ??
      `Orchestrator request failed with status ${response.status}`,
    traceId: response.traceId ?? body.traceId ?? '',
    details: body.details,
  }
  return parseErrorEnvelope(
    envelope as ErrorEnvelope,
    response.status,
    response.retryAfter,
  )
}
