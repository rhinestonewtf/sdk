import type { ResolvedAuth } from '../../config/resolved'
import { createHttpAuth, type HttpAuthPort } from '../http/auth'
import type { SerializedIntentInput } from './public'

export interface OrchestratorAuthPort extends HttpAuthPort {
  /**
   * Whether a quote with this sponsorship flag would carry an intent-scoped
   * grant, so the caller can check the approval input binds the body first.
   */
  readonly requestsIntentExtension: (sponsored: boolean) => boolean
  readonly getQuoteHeaders: (
    intentInput: SerializedIntentInput,
    sponsored: boolean,
  ) => Promise<Readonly<Record<string, string>>>
}

export function createOrchestratorAuth(
  auth: ResolvedAuth,
): OrchestratorAuthPort {
  const { getHeaders } = createHttpAuth(auth)
  if (auth.kind === 'api-key') {
    return {
      getHeaders,
      requestsIntentExtension: () => false,
      getQuoteHeaders: getHeaders,
    }
  }

  return {
    getHeaders,
    requestsIntentExtension: (sponsored) =>
      sponsored && auth.getIntentExtensionToken !== undefined,
    getQuoteHeaders: async (intentInput, sponsored) => ({
      ...(await getHeaders()),
      ...(sponsored && auth.getIntentExtensionToken
        ? {
            'X-Intent-Extension': `Bearer ${await auth.getIntentExtensionToken(intentInput)}`,
          }
        : {}),
    }),
  }
}
