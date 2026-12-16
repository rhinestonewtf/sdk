import type { ResolvedAuth } from '../../config/resolved'

export interface HttpAuthPort {
  readonly getHeaders: () => Promise<Readonly<Record<string, string>>>
}

export function createHttpAuth(auth: ResolvedAuth): HttpAuthPort {
  if (auth.kind === 'api-key') {
    const headers = Object.freeze({ 'x-api-key': auth.apiKey })
    return { getHeaders: async () => headers }
  }

  const accessToken = async (): Promise<string> =>
    typeof auth.accessToken === 'function'
      ? await auth.accessToken()
      : auth.accessToken
  return {
    getHeaders: async () => ({
      Authorization: `Bearer ${await accessToken()}`,
    }),
  }
}
