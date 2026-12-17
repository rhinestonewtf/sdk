import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import {
  chainIdFromReference,
  chainVm,
  formatCaip2,
  isCaip2,
  parseCaip2,
  toEvmChainReference,
} from './caip2'
import { solanaDevnet, solanaMainnet, tronMainnet } from './non-evm'

describe('CAIP-2', () => {
  test.each([
    [1, 'eip155:1'],
    [8453, 'eip155:8453'],
    [792703809, 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp'],
    [792703810, 'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1'],
    [728126428, 'tron:mainnet'],
  ] as const)('formats and parses %i', (id, caip2) => {
    expect(formatCaip2(id)).toBe(caip2)
    expect(chainIdFromReference(parseCaip2(caip2))).toBe(id)
    expect(isCaip2(caip2)).toBe(true)
  })

  // A descriptor is only as good as its wire-table entry: without one,
  // `parseCaip2(chain.caip2)` throws and `targetChain: <descriptor>` fails at
  // the first hop, while the descriptor itself still typechecks. Generic over
  // the exported set so the next chain cannot ship half-wired.
  test.each([
    ['solanaMainnet', solanaMainnet],
    ['solanaDevnet', solanaDevnet],
    ['tronMainnet', tronMainnet],
  ])('addresses the destination %s names', (_name, chain) => {
    expect(isCaip2(chain.caip2)).toBe(true)
    expect(formatCaip2(chainIdFromReference(parseCaip2(chain.caip2)))).toBe(
      chain.caip2,
    )
  })

  test('rejects malformed and unknown values', () => {
    expect(() => parseCaip2('eip155:-1')).toThrow()
    expect(() => parseCaip2('eip155:01')).toThrow()
    expect(() => parseCaip2('cosmos:cosmoshub-4')).toThrow()
    expect(isCaip2('not-a-chain')).toBe(false)
    expect(() => formatCaip2(-1)).toThrow('Invalid chain id')
    expect(() => formatCaip2(Number.MAX_SAFE_INTEGER + 1)).toThrow(
      'Invalid chain id',
    )
    expect(() => toEvmChainReference(792703809)).toThrow('not EVM-compatible')
    expect(() => toEvmChainReference(792703810)).toThrow('not EVM-compatible')
  })

  test('materializes EVM references and rejects invalid non-EVM references', () => {
    expect(toEvmChainReference(1)).toEqual({
      kind: 'evm',
      id: 1,
      caip2: 'eip155:1',
    })
    expect(() =>
      chainIdFromReference({
        kind: 'non-evm',
        namespace: 'unknown',
        reference: 'chain',
        caip2: 'unknown:chain',
      }),
    ).toThrow('Invalid CAIP-2')
  })

  test('round-trips arbitrary non-negative EVM chain ids', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 2 ** 31 - 1 }), (chainId) => {
        const caip2 = `eip155:${chainId}`
        expect(chainIdFromReference(parseCaip2(caip2))).toBe(chainId)
      }),
    )
  })
})

describe('chainVm', () => {
  test.each([
    ['eip155:8453', 'evm'],
    ['solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp', 'svm'],
    ['tron:mainnet', 'tvm'],
  ] as const)('reads %s as %s', (caip2, vm) => {
    expect(chainVm(parseCaip2(caip2))).toBe(vm)
  })

  test('refuses a namespace it does not classify', () => {
    expect(() =>
      chainVm({
        kind: 'non-evm',
        namespace: 'cosmos',
        reference: 'hub',
        caip2: 'cosmos:hub',
      }),
    ).toThrow('Unsupported chain namespace')
  })
})
