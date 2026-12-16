import type { ResolvedSdkConfig } from '../../config/resolved'
import { createHttpAuth, type HttpAuthPort } from '../http/auth'
import {
  type FetchPort,
  fetchOrchestratorJson,
  resolveOrchestratorUrl,
} from '../http/fetch'
import { SDK_VERSION } from '../http/version'
import { parseOrchestratorV2Error } from './errors'
import type { OrchestratorV2Port } from './port'
import { fromWireIntentResponse, toWireIntentRequest } from './wire'

export const ORCHESTRATOR_V2_URLS: Readonly<
  Partial<Record<ResolvedSdkConfig['environment'], string>>
> = {
  development: 'https://dev.v2.orchestrator.rhinestone.dev',
}

export interface OrchestratorV2ClientOptions {
  readonly url: string
  readonly auth: HttpAuthPort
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

export function createConfiguredOrchestratorV2Client(
  config: ResolvedSdkConfig,
  fetch?: FetchPort,
): OrchestratorV2Port | undefined {
  const url = ORCHESTRATOR_V2_URLS[config.environment]
  if (!url) return undefined
  return createOrchestratorV2Client({
    url,
    auth: createHttpAuth(config.auth),
    headers: config.headers,
    ...(fetch ? { fetch } : {}),
  })
}
