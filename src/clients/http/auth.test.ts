import { describe, expect, test, vi } from 'vitest'
import { createHttpAuth } from './auth'

describe('http auth', () => {
  test('resolves the access token on every request', async () => {
    const accessToken = vi
      .fn<() => Promise<string>>()
      .mockResolvedValueOnce('first')
      .mockResolvedValueOnce('second')
    const auth = createHttpAuth({ kind: 'jwt', accessToken })

    expect(await auth.getHeaders()).toEqual({ Authorization: 'Bearer first' })
    expect(await auth.getHeaders()).toEqual({ Authorization: 'Bearer second' })
    expect(accessToken).toHaveBeenCalledTimes(2)
  })
})
