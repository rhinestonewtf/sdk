import type { ResolvedSdkConfig } from '../../config/resolved'
import {
  createOrchestratorAuth,
  type OrchestratorAuthPort,
} from '../orchestrator/auth'
import { SDK_VERSION } from '../orchestrator/client'
import {
  type FetchPort,
  fetchOrchestratorJson,
  resolveOrchestratorUrl,
} from '../orchestrator/fetch'
import { parseOrchestratorV2Error } from './errors'
import type { OrchestratorV2Port } from './port'
import { fromWireIntentResponse, toWireIntentRequest } from './wire'

/** orchestrator-v2 per SDK environment. Production is not public yet. */
export const ORCHESTRATOR_V2_URLS = {
  development: 'https://dev.v2.orchestrator.rhinestone.dev',
  production: 'https://v2.orchestrator.rhinestone.dev',
} as const satisfies Record<ResolvedSdkConfig['environment'], string>

export interface OrchestratorV2ClientOptions {
  readonly url: string
  readonly auth: Pick<OrchestratorAuthPort, 'getHeaders'>
  readonly headers?: Readonly<Record<string, string>>
  readonly fetch?: FetchPort
}

export function createOrchestratorV2Client(
  options: OrchestratorV2ClientOptions,
): OrchestratorV2Port {
  const fetchPort = options.fetch ?? globalThis.fetch
  return {
    submitIntent: async (intent) => {
      const body = toWireIntentRequest(intent)
      return fromWireIntentResponse(
        await fetchOrchestratorJson({
          fetch: fetchPort,
          url: resolveOrchestratorUrl(options.url, 'intents'),
          init: {
            method: 'POST',
            // No `x-api-version`: orchestrator-v2 is not versioned by header.
            headers: {
              'Content-Type': 'application/json',
              'x-sdk-version': SDK_VERSION,
              ...(await options.auth.getHeaders()),
              ...options.headers,
            },
            body: JSON.stringify(body),
          },
          toError: parseOrchestratorV2Error,
        }),
        intent.intentId,
      )
    },
  }
}

/** Same edge auth and custom headers as v1; `endpointUrl` addresses v1 only. */
export function createConfiguredOrchestratorV2Client(
  config: ResolvedSdkConfig,
  fetch?: FetchPort,
): OrchestratorV2Port {
  return createOrchestratorV2Client({
    url: ORCHESTRATOR_V2_URLS[config.environment],
    auth: createOrchestratorAuth(config.auth),
    headers: config.headers,
    ...(fetch ? { fetch } : {}),
  })
}
