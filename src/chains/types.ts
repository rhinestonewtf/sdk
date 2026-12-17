export interface EvmChainReference {
  readonly kind: 'evm'
  readonly id: number
  readonly caip2: `eip155:${number}`
}

export interface NonEvmChainReference {
  readonly kind: 'non-evm'
  readonly namespace: string
  readonly reference: string
  readonly caip2: `${string}:${string}`
}

export type ChainReference = EvmChainReference | NonEvmChainReference
