import type { ResolvedAuth } from '../../config/resolved'

export interface HttpAuthPort {
  readonly getHeaders: () => Promise<Readonly<Record<string, string>>>
}

export function createHttpAuth(auth: ResolvedAuth): HttpAuthPort {
  const headers = Object.freeze({ 'x-api-key': auth.apiKey })
  return { getHeaders: async () => headers }
}
