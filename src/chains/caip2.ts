import type { EvmChainReference } from './types'

// Numeric aliases for Tron mainnet, Solana mainnet and Solana devnet.
const NON_EVM_CHAIN_IDS = [728126428, 792703809, 792703810]

export function toEvmChainReference(chainId: number): EvmChainReference {
  if (!Number.isSafeInteger(chainId) || chainId < 0) {
    throw new Error(`Invalid chain id: ${chainId}`)
  }
  if (NON_EVM_CHAIN_IDS.includes(chainId)) {
    throw new Error(`Chain ${chainId} is not EVM-compatible`)
  }
  return { kind: 'evm', id: chainId, caip2: `eip155:${chainId}` }
}
