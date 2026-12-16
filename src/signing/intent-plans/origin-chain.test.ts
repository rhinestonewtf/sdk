import type { TypedDataDefinition } from 'viem'
import { describe, expect, test } from 'vitest'
import { signatureSpansMultipleChains } from './origin-chain'

const verifyingContract = '0x0000000000000000000000000000000000000001' as const

const singleChainOps = {
  domain: { chainId: 8453, verifyingContract },
  types: { SingleChainOps: [{ name: 'nonce', type: 'uint256' }] },
  primaryType: 'SingleChainOps',
  message: { nonce: 1n },
} as const satisfies TypedDataDefinition

// No `chainId` in the domain — the contract verifies this one with
// `_hashTypedDataSansChainId` so that one signature covers every leg.
const multiChainOps = {
  domain: { name: 'IntentExecutor', version: 'v0.0.1', verifyingContract },
  types: {
    MultiChainOps: [
      { name: 'account', type: 'address' },
      { name: 'ops', type: 'ChainOps[]' },
    ],
    ChainOps: [
      { name: 'chainId', type: 'uint256' },
      { name: 'nonce', type: 'uint256' },
    ],
  },
  primaryType: 'MultiChainOps',
  message: {
    account: verifyingContract,
    ops: [
      { chainId: 42161n, nonce: 1n },
      { chainId: 10n, nonce: 2n },
    ],
  },
} as const satisfies TypedDataDefinition

function withMessage(message: unknown): TypedDataDefinition {
  return { ...multiChainOps, message } as unknown as TypedDataDefinition
}

function withDomainChainId(chainId: unknown): TypedDataDefinition {
  return {
    ...singleChainOps,
    domain: { ...singleChainOps.domain, chainId },
  } as unknown as TypedDataDefinition
}

describe('origin payload chain', () => {
  test('recognises how many chains one signature has to reach', () => {
    expect(signatureSpansMultipleChains(withDomainChainId(null))).toBe(false)
    expect(signatureSpansMultipleChains(multiChainOps)).toBe(true)
    expect(signatureSpansMultipleChains(singleChainOps)).toBe(false)
    expect(
      signatureSpansMultipleChains({
        ...multiChainOps,
        domain: undefined,
      } as unknown as TypedDataDefinition),
    ).toBe(true)
  })

  test('does not call same-chain legs multi-chain', () => {
    // `MultiChainOps` does not require its leaves to be on different chains:
    // same-chain legs with distinct nonces are a valid set, and are how a
    // bundle splits its destination ops across blocks. The domain is chainless
    // either way, so the domain alone cannot answer this — and a chain-bound
    // wrapper validates on every leg of a same-chain set.
    expect(
      signatureSpansMultipleChains(
        withMessage({
          account: verifyingContract,
          ops: [
            { chainId: 8453n, nonce: 1n },
            { chainId: 8453n, nonce: 2n },
          ],
        }),
      ),
    ).toBe(false)
    expect(
      signatureSpansMultipleChains(withMessage({ ops: [{ chainId: 1n }] })),
    ).toBe(false)
    expect(signatureSpansMultipleChains(withMessage({ ops: [] }))).toBe(false)
    expect(signatureSpansMultipleChains(withMessage({ ops: 'nope' }))).toBe(
      false,
    )
    // An unreadable leaf drops out rather than counting as its own chain.
    expect(
      signatureSpansMultipleChains(
        withMessage({
          ops: [{ chainId: 1n }, { chainId: null }, { chainId: 'bad' }],
        }),
      ),
    ).toBe(false)
  })
})
