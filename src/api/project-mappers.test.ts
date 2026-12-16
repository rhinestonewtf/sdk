import { mainnet } from 'viem/chains'
import { describe, expect, test } from 'vitest'
import {
  toOrchestratorSplitRequest,
  toPublicSplitResult,
} from './project-mappers'

const address = '0x0000000000000000000000000000000000000001' as const
describe('SDK project boundary adapters', () => {
  test('maps public split requests with and without settlement filters', () => {
    expect(
      toOrchestratorSplitRequest({
        chain: mainnet,
        tokens: { [address]: 2n },
        settlementLayers: { include: ['RELAY'] },
      }),
    ).toEqual({
      chainId: 1,
      tokens: { [address]: 2n },
      settlementLayers: { include: ['RELAY'] },
    })

    expect(
      toOrchestratorSplitRequest({
        chain: mainnet,
        tokens: { [address]: 2n },
      }),
    ).toEqual({ chainId: 1, tokens: { [address]: 2n } })
  })

  test('returns mutable public split results', () => {
    const internalIntent = { [address]: 2n }
    const result = toPublicSplitResult({
      traceId: 'trace-split',
      intents: [internalIntent],
    })

    expect(result).toEqual({
      traceId: 'trace-split',
      intents: [{ [address]: 2n }],
    })
    expect(result.intents[0]).not.toBe(internalIntent)
  })
})
