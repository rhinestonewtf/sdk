import { ORCHESTRATOR_V2_URLS } from '../../src/clients/orchestrator-v2/client'
import type { WireIntentRequest } from '../../src/clients/orchestrator-v2/wire'

type FakeIntentRequest = {
  readonly headers: Headers
  readonly body: WireIntentRequest
}

type Responder = (
  request: FakeIntentRequest,
) => Response | Error | Promise<Response | Error>

export type FakeOrchestratorV2 = {
  readonly fetch: typeof fetch
  readonly requests: readonly FakeIntentRequest[]
  respond(...responders: Responder[]): void
}

export function errorResponse(status: number, code: string) {
  return Response.json(
    { code, message: `fake ${code}`, details: null },
    { status },
  )
}

export function createFakeOrchestratorV2(): FakeOrchestratorV2 {
  const passthrough = globalThis.fetch
  const requests: FakeIntentRequest[] = []
  const responders: Responder[] = []
  const created: Responder = ({ body }) =>
    Response.json({ intentId: body.intentId }, { status: 201 })
  return {
    requests,
    respond: (...next) => {
      responders.push(...next)
    },
    fetch: (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input)
      if (url !== `${ORCHESTRATOR_V2_URLS.development}/intents`) {
        return passthrough(input, init)
      }
      const request = {
        headers: new Headers(init?.headers),
        body: JSON.parse(String(init?.body)),
      }
      requests.push(request)
      const response = await (responders.shift() ?? created)(request)
      if (response instanceof Error) throw response
      return response
    }) as typeof fetch,
  }
}
