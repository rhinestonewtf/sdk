import { describe, expect, test, vi } from 'vitest'
import { UnsupportedSponsorshipApprovalError } from '../../errors/execution'
import { version } from '../../package.json'
import { InternalServerError, type RateLimitedError } from '../http/errors'
import type { FetchPort } from '../http/fetch'
import { createOrchestratorAuth } from './auth'
import { createOrchestratorClient } from './client'
import type { SerializedIntentInput } from './public'
import { projectSponsorshipApproval } from './sponsorship-approval'
import type { OrchestratorIntentRequest, OrchestratorQuote } from './types'

function bridgeFillOf(route: OrchestratorQuote | undefined) {
  return route?.purpose === 'execution' ? route.bridgeFill : undefined
}

const address = '0x0000000000000000000000000000000000000001' as const
const SOLANA = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp'
const fees = {
  total: { usd: 0 },
  breakdown: {
    gas: { usd: 0, sponsored: false },
    bridge: { usd: 0, sponsored: false },
    swap: { usd: 0, sponsored: false },
    app: { usd: 0, sponsored: false },
    protocol: { usd: 0, sponsored: false },
    sponsorSurcharge: { usd: 0, sponsored: false },
  },
}

function route(overrides: Record<string, unknown> = {}) {
  return {
    intentId: 'intent-1',
    purpose: 'execution',
    expiresAt: 1,
    estimatedFillTime: { seconds: 2 },
    settlementLayer: 'SAME_CHAIN',
    plan: { source: [], destination: {}, deployments: [] },
    cost: { input: [], output: [], fees },
    requirements: [],
    signingRequests: [],
    ...overrides,
  }
}

function quoted(routes: unknown[], init?: ResponseInit) {
  return new Response(JSON.stringify({ status: 'quoted', routes }), init)
}

const request: OrchestratorIntentRequest = {
  account: { evm: { type: 'erc7579', address, signatureMode: 1 } },
  destination: {
    vm: 'evm',
    chainId: 'eip155:10',
    execution: { calls: [{ to: address, value: 2n, data: '0x' }] },
  },
  source: {
    vm: 'evm',
    chainId: 'eip155:1',
    token: address,
    maxAmount: 4n,
    auxiliaryFunds: 3n,
  },
}

function client(fetch: FetchPort) {
  return createOrchestratorClient({
    url: 'https://orchestrator.example',
    auth: createOrchestratorAuth({ kind: 'api-key', apiKey: 'secret' }),
    headers: { 'x-custom': 'value' },
    fetch,
  })
}

describe('orchestrator client', () => {
  test('preserves an explicit version header override', async () => {
    const fetch = vi.fn(async () => quoted([route()]))
    const overridden = createOrchestratorClient({
      url: 'https://orchestrator.example',
      auth: createOrchestratorAuth({ kind: 'api-key', apiKey: 'secret' }),
      headers: { 'x-sdk-version': 'custom' },
      fetch,
    })
    await overridden.createQuote(request)
    expect(fetch).toHaveBeenCalledWith(
      'https://orchestrator.example/quotes',
      expect.objectContaining({
        headers: expect.objectContaining({ 'x-sdk-version': 'custom' }),
      }),
    )
  })

  test('sends the Caucasus envelope, version header and auth, and folds the trace id', async () => {
    const fetch = vi.fn(
      async (_url: string | URL | Request, init?: RequestInit) => {
        expect(JSON.parse(String(init?.body))).toEqual({
          account: { evm: { type: 'erc7579', address, signatureMode: 1 } },
          destination: {
            vm: 'evm',
            chainId: 'eip155:10',
            execution: { calls: [{ to: address, value: '2', data: '0x' }] },
          },
          source: {
            vm: 'evm',
            chainId: 'eip155:1',
            token: address,
            maxAmount: '4',
            auxiliaryFunds: '3',
          },
        })
        return quoted(
          [
            route({
              requirements: [
                {
                  kind: 'erc20Approval',
                  vm: 'evm',
                  chainId: 'eip155:1',
                  account: { address, type: 'erc7579' },
                  tokenAddress: address,
                  amount: '4',
                  spender: address,
                },
              ],
              cost: {
                input: [
                  {
                    chainId: 'eip155:1',
                    tokenAddress: address,
                    symbol: 'TEST',
                    decimals: 18,
                    price: { usd: 2 },
                    amount: '3',
                  },
                ],
                output: [],
                fees,
              },
            }),
          ],
          { headers: { 'x-trace-id': 'trace-1' } },
        )
      },
    )

    const result = await client(fetch).createQuote(request)

    expect(result.traceId).toBe('trace-1')
    expect(result.routes[0]?.cost.input).toEqual([
      {
        chainId: 'eip155:1',
        tokenAddress: address,
        symbol: 'TEST',
        decimals: 18,
        price: { usd: 2 },
        amount: 3n,
      },
    ])
    expect(result.routes[0]?.requirements[0]).toMatchObject({
      kind: 'erc20Approval',
      amount: 4n,
    })
    expect(fetch).toHaveBeenCalledWith(
      'https://orchestrator.example/quotes',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          'x-api-key': 'secret',
          'x-custom': 'value',
          'x-api-version': '2026-09.caucasus',
          'x-sdk-version': version,
        }),
      }),
    )
  })

  test('submits the intent id and ordered proofs, and never the intent extension', async () => {
    const accessToken = vi.fn(async () => 'access')
    const extension = vi.fn(async () => 'extension')
    const fetch = vi.fn(
      async (_url: string | URL | Request, init?: RequestInit) => {
        expect(init?.headers).toMatchObject({ Authorization: 'Bearer access' })
        expect(init?.headers).not.toHaveProperty('X-Intent-Extension')
        expect(init?.headers).not.toHaveProperty('x-api-key')
        const body = JSON.parse(String(init?.body))
        expect(body).toEqual({
          intentId: 'intent-1',
          proofs: [
            { kind: 'eip712', signature: '0xaa' },
            {
              kind: 'eip7702',
              nonce: 3,
              signature: { r: '0x01', s: '0x02', yParity: 1 },
            },
          ],
        })
        // No legacy role-keyed signature or authorization bags.
        expect(body).not.toHaveProperty('signatures')
        expect(body).not.toHaveProperty('authorizations')
        return Response.json({ intentId: 'intent-1' })
      },
    )
    const jwtClient = createOrchestratorClient({
      url: 'https://orchestrator.example',
      auth: createOrchestratorAuth({
        kind: 'jwt',
        accessToken,
        getIntentExtensionToken: extension,
      }),
      fetch,
    })

    const submitted = await jwtClient.submitIntent({
      intentId: 'intent-1',
      proofs: [
        { kind: 'eip712', signature: '0xaa' },
        {
          kind: 'eip7702',
          nonce: 3,
          signature: { r: '0x01', s: '0x02', yParity: 1 },
        },
      ],
    })

    expect(submitted.intentId).toBe('intent-1')
    expect(fetch).toHaveBeenCalledOnce()
    expect(accessToken).toHaveBeenCalledOnce()
    expect(extension).not.toHaveBeenCalled()
  })

  describe('quote-time sponsorship approval', () => {
    // Exactly what `projectSponsorshipApproval` derives from `request`.
    const boundInput = {
      contractVersion: 'sdk-3.0.0-caucasus',
      account: { evm: { type: 'erc7579', address, signatureMode: 1 } },
      source: {
        vm: 'evm',
        chainId: 'eip155:1',
        token: address,
        maxAmount: '4',
        auxiliaryFunds: '3',
      },
      destination: {
        vm: 'evm',
        chainId: 'eip155:10',
        execution: { calls: [{ to: address, value: '2', data: '0x' }] },
      },
      options: {},
    } satisfies SerializedIntentInput

    function jwtClient(getIntentExtensionToken?: () => Promise<string>) {
      const fetch = vi.fn(
        async (_url: string | URL | Request, _init?: RequestInit) =>
          quoted([route()]),
      )
      const client = createOrchestratorClient({
        url: 'https://orchestrator.example',
        auth: createOrchestratorAuth({
          kind: 'jwt',
          accessToken: 'access',
          ...(getIntentExtensionToken ? { getIntentExtensionToken } : {}),
        }),
        fetch,
      })
      return { client, fetch }
    }

    test('presents the grant with a sponsored quote, over the body it sends', async () => {
      const extension = vi.fn(async () => 'extension')
      const { client, fetch } = jwtClient(extension)

      await client.createQuote(request, {
        intentInput: boundInput,
        sponsored: true,
      })

      expect(extension).toHaveBeenCalledOnce()
      expect(extension).toHaveBeenCalledWith(boundInput)
      const [url, init] = fetch.mock.calls[0]!
      expect(url).toBe('https://orchestrator.example/quotes')
      expect(init?.headers).toMatchObject({
        Authorization: 'Bearer access',
        'X-Intent-Extension': 'Bearer extension',
      })
      expect(
        projectSponsorshipApproval(JSON.parse(String(init?.body))),
      ).toEqual(boundInput)
    })

    test('neither checks nor presents a grant for an unsponsored quote or without a getter', async () => {
      // A mismatching input proves the guard does not run on these paths.
      const unbound = {
        ...boundInput,
        destination: { ...boundInput.destination, chainId: 'eip155:1' },
      }
      const extension = vi.fn(async () => 'extension')
      const unsponsored = jwtClient(extension)
      await unsponsored.client.createQuote(request, {
        intentInput: unbound,
        sponsored: false,
      })
      const withoutGetter = jwtClient()
      await withoutGetter.client.createQuote(request, {
        intentInput: unbound,
        sponsored: true,
      })
      const apiKey = vi.fn(async () => quoted([route()]))
      await client(apiKey).createQuote(request, {
        intentInput: unbound,
        sponsored: true,
      })

      expect(extension).not.toHaveBeenCalled()
      for (const fetch of [unsponsored.fetch, withoutGetter.fetch]) {
        expect(fetch).toHaveBeenCalledOnce()
        expect(fetch.mock.calls[0]?.[1]?.headers).not.toHaveProperty(
          'X-Intent-Extension',
        )
      }
      expect(apiKey).toHaveBeenCalledOnce()
    })

    test.each([
      [
        'an approval input that differs from the body',
        request,
        {
          ...boundInput,
          destination: { ...boundInput.destination, chainId: 'eip155:1' },
        },
        { reason: 'mismatch', field: 'destination.chainId' },
      ],
      [
        'a body the approval input cannot represent',
        { ...request, options: { selectionStrategy: 'cheapest' } },
        boundInput,
        { reason: 'unsupported', field: 'options.selectionStrategy' },
      ],
    ] as const)(
      'refuses %s before asking for a grant or quoting',
      async (_label, body, intentInput, context) => {
        const extension = vi.fn(async () => 'extension')
        const { client, fetch } = jwtClient(extension)

        const quote = client.createQuote(body as OrchestratorIntentRequest, {
          intentInput,
          sponsored: true,
        })

        await expect(quote).rejects.toBeInstanceOf(
          UnsupportedSponsorshipApprovalError,
        )
        await expect(quote).rejects.toMatchObject({ context })
        expect(extension).not.toHaveBeenCalled()
        expect(fetch).not.toHaveBeenCalled()
      },
    )

    test('stops on a denied grant without quoting', async () => {
      const denied = new Error('denied')
      const { client, fetch } = jwtClient(async () => {
        throw denied
      })

      await expect(
        client.createQuote(request, {
          intentInput: boundInput,
          sponsored: true,
        }),
      ).rejects.toBe(denied)
      expect(fetch).not.toHaveBeenCalled()
    })
  })

  test('maps the LZ handle and keeps a route the SDK predates untracked', async () => {
    const result = await client(async () =>
      quoted([
        route({
          intentId: 'intent-lz',
          settlementLayer: 'LZ',
          bridgeFill: {
            type: 'LZ',
            destinationChainId: 'eip155:8453',
            quoteId: 'quote-1',
            dstChainKey: 'base',
            routeTypes: ['STARGATE_V2_TAXI', 'CCTP_V2'],
            fillExpirationPeriod: 60,
            fillStatusTimeout: 30,
          },
        }),
        route({
          intentId: 'intent-future',
          settlementLayer: 'FUTURE',
          bridgeFill: {
            type: 'FUTURE',
            destinationChainId: 'eip155:8453',
            someHandle: 'handle-1',
            fillStatusTimeout: 30,
          },
        }),
      ]),
    ).createQuote(request)

    expect(bridgeFillOf(result.routes[0])).toMatchObject({
      type: 'LZ',
      destinationChainId: 'eip155:8453',
      quoteId: 'quote-1',
      routeTypes: ['STARGATE_V2_TAXI', 'CCTP_V2'],
    })
    // An unknown layer costs the tracking handle, never the quote.
    expect(result.routes[1]?.intentId).toBe('intent-future')
    expect(result.routes[1]).not.toHaveProperty('bridgeFill')
  })

  test('keeps mixed-namespace cost legs and provider ids for a Solana route', async () => {
    const mint = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
    const result = await client(async () =>
      quoted([
        route({
          settlementLayer: 'ECO',
          cost: {
            input: [
              {
                chainId: SOLANA,
                tokenAddress: mint,
                symbol: 'USDC',
                decimals: 6,
                price: { usd: 1 },
                amount: '101000',
              },
            ],
            output: [
              {
                chainId: 'eip155:8453',
                tokenAddress: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913',
                symbol: 'USDC',
                decimals: 6,
                price: { usd: 1 },
                amount: '100000',
              },
            ],
            fees,
          },
          bridgeFill: {
            type: 'ECO',
            destinationChainId: SOLANA,
            providerDestinationChainId: 1399811149,
            intentHash: `0x${'35'.repeat(32)}`,
            fillStatusTimeout: 14400,
          },
        }),
      ]),
    ).createQuote(request)

    // The provider's own id for the delivery chain is the only handle that
    // resolves a Solana fill with Eco, and it is opaque metadata — distinct
    // from the public CAIP-2 chain id beside it.
    expect(bridgeFillOf(result.routes[0])).toMatchObject({
      destinationChainId: SOLANA,
      providerDestinationChainId: 1399811149,
    })
    expect(result.routes[0]?.cost.input[0]).toMatchObject({
      chainId: SOLANA,
      tokenAddress: mint,
      amount: 101000n,
    })
  })

  test('asks for full status details only when requested', async () => {
    const fetch = vi.fn(async () =>
      Response.json({
        intentId: 'intent-1',
        purpose: 'execution',
        status: 'COMPLETED',
        operations: [],
        refunds: [],
      }),
    )
    const statusClient = client(fetch)

    await statusClient.getIntentStatus('intent-1')
    expect(fetch).toHaveBeenLastCalledWith(
      'https://orchestrator.example/intents/intent-1',
      expect.anything(),
    )

    await statusClient.getIntentStatus('intent-1', { full: true })
    expect(fetch).toHaveBeenLastCalledWith(
      'https://orchestrator.example/intents/intent-1?full=true',
      expect.anything(),
    )
  })

  test('maps error envelope metadata', async () => {
    const errorClient = client(
      async () =>
        new Response(
          JSON.stringify({ code: 'TOO_MANY_REQUESTS', message: 'slow' }),
          {
            status: 429,
            headers: { 'retry-after': '3', 'x-trace-id': 'trace-error' },
          },
        ),
    )

    await expect(errorClient.getIntentStatus('intent-1')).rejects.toMatchObject(
      {
        message: 'slow',
        statusCode: 429,
        code: 'TOO_MANY_REQUESTS',
        retryAfter: '3',
        traceId: 'trace-error',
      } satisfies Partial<RateLimitedError>,
    )
  })

  test.each(['<html>bad gateway</html>', 'null'])(
    'reads a %s error body as an internal error',
    async (body) => {
      const errorClient = client(
        async () =>
          new Response(body, {
            status: 502,
            headers: { 'x-trace-id': 'trace-error' },
          }),
      )

      await expect(errorClient.getIntentStatus('intent-1')).rejects.toSatisfy(
        (error) =>
          error instanceof InternalServerError &&
          error.message === 'Orchestrator request failed with status 502' &&
          error.statusCode === 502 &&
          error.traceId === 'trace-error',
      )
    },
  )

  describe('chain catalog', () => {
    const chains = (name: string) =>
      new Response(
        JSON.stringify({
          'eip155:8453': { name, testnet: false, supportedTokens: [] },
        }),
      )
    const clientWith = (fetch: () => Promise<Response>) =>
      createOrchestratorClient({
        url: 'https://orchestrator.example',
        auth: createOrchestratorAuth({ kind: 'api-key', apiKey: 'secret' }),
        fetch,
      })

    test('reuses the catalog within the TTL and refetches after it', async () => {
      vi.useFakeTimers()
      try {
        const fetch = vi
          .fn()
          .mockResolvedValueOnce(chains('first'))
          .mockResolvedValueOnce(chains('second'))
        const client = clientWith(fetch)
        const name = async () =>
          (await client.getChainCatalog()).getChainInfo(8453)?.name
        expect(await name()).toBe('first')
        vi.advanceTimersByTime(10 * 60 * 1000 - 1)
        expect(await name()).toBe('first')
        expect(fetch).toHaveBeenCalledTimes(1)
        vi.advanceTimersByTime(1)
        expect(await name()).toBe('second')
        expect(fetch).toHaveBeenCalledTimes(2)
      } finally {
        vi.useRealTimers()
      }
    })

    test('does not cache a failed fetch', async () => {
      const fetch = vi
        .fn()
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ message: 'down' }), { status: 503 }),
        )
        .mockResolvedValueOnce(chains('back'))
      const client = clientWith(fetch)
      await expect(client.getChainCatalog()).rejects.toThrow()
      expect((await client.getChainCatalog()).getChainInfo(8453)?.name).toBe(
        'back',
      )
      expect(fetch).toHaveBeenCalledTimes(2)
    })

    test('shares in-flight reads and an old rejection cannot evict a refresh', async () => {
      vi.useFakeTimers()
      try {
        let rejectOld!: (reason: Error) => void
        const old = new Promise<Response>((_, reject) => {
          rejectOld = reject
        })
        const fetch = vi
          .fn()
          .mockReturnValueOnce(old)
          .mockResolvedValueOnce(chains('new'))
        const client = clientWith(fetch)
        const first = client.getChainCatalog()
        expect(client.getChainCatalog()).toBe(first)
        const rejection = expect(first).rejects.toThrow('old failed')
        vi.advanceTimersByTime(10 * 60 * 1000)
        const refreshed = client.getChainCatalog()
        expect((await refreshed).getChainInfo(8453)?.name).toBe('new')
        rejectOld(new Error('old failed'))
        await rejection
        expect(client.getChainCatalog()).toBe(refreshed)
        expect(fetch).toHaveBeenCalledTimes(2)
      } finally {
        vi.useRealTimers()
      }
    })
  })
})
