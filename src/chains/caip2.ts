import type { ChainReference, EvmChainReference } from './types'

const NON_EVM_CHAINS = [
  { id: 728126428, caip2: 'tron:mainnet' },
  {
    id: 792703809,
    caip2: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp',
  },
  {
    id: 792703810,
    caip2: 'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1',
  },
] as const satisfies ReadonlyArray<{
  id: number
  caip2: string
}>

const evmPattern = /^eip155:(0|[1-9]\d*)$/

export function formatCaip2(chainId: number): string {
  if (!Number.isSafeInteger(chainId) || chainId < 0) {
    throw new Error(`Invalid chain id: ${chainId}`)
  }
  const nonEvm = NON_EVM_CHAINS.find((chain) => chain.id === chainId)
  return nonEvm ? nonEvm.caip2 : `eip155:${chainId}`
}

export function chainIdFromCaip2(value: string): number | undefined {
  if (evmPattern.test(value)) {
    return Number(value.slice('eip155:'.length))
  }
  return NON_EVM_CHAINS.find((chain) => chain.caip2 === value)?.id
}

export function parseCaip2(value: string): ChainReference {
  if (evmPattern.test(value)) {
    const id = Number(value.slice('eip155:'.length))
    return { kind: 'evm', id, caip2: `eip155:${id}` }
  }
  const id = chainIdFromCaip2(value)
  if (id === undefined) {
    throw new Error(`Invalid CAIP-2 chain id: ${value}`)
  }
  const separator = value.indexOf(':')
  return {
    kind: 'non-evm',
    namespace: value.slice(0, separator),
    reference: value.slice(separator + 1),
    caip2: value as `${string}:${string}`,
  }
}

export function toEvmChainReference(chainId: number): EvmChainReference {
  const caip2 = formatCaip2(chainId)
  if (!caip2.startsWith('eip155:')) {
    throw new Error(`Chain ${chainId} is not EVM-compatible`)
  }
  return {
    kind: 'evm',
    id: chainId,
    caip2: caip2 as `eip155:${number}`,
  }
}

/** The VM a chain actually executes under, as Caucasus tags a destination. */
export type ChainVm = 'evm' | 'svm' | 'tvm'

export function chainVm(chain: ChainReference): ChainVm {
  const namespace = chain.caip2.slice(0, chain.caip2.indexOf(':'))
  switch (namespace) {
    case 'solana':
      return 'svm'
    case 'tron':
      return 'tvm'
    case 'eip155':
      return 'evm'
    default:
      throw new Error(`Unsupported chain namespace: ${chain.caip2}`)
  }
}

export function chainIdFromReference(chain: ChainReference): number {
  if (chain.kind === 'evm') return chain.id
  const id = chainIdFromCaip2(chain.caip2)
  if (id === undefined) {
    throw new Error(`Invalid CAIP-2 chain id: ${chain.caip2}`)
  }
  return id
}

export function isCaip2(value: string): boolean {
  return evmPattern.test(value) || chainIdFromCaip2(value) !== undefined
}
