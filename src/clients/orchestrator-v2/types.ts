import type { Address, Hex } from 'viem'

export interface OrchestratorV2EvmCall {
  readonly to: Address
  readonly data: Hex
}

export interface OrchestratorV2EvmLeg {
  readonly type: 'evm'
  readonly chainId: `eip155:${number}`
  readonly calls: readonly OrchestratorV2EvmCall[]
}

export interface OrchestratorV2SolanaAccountMeta {
  readonly pubkey: string
  readonly isSigner: boolean
  readonly isWritable: boolean
}

export interface OrchestratorV2SolanaInstruction {
  readonly programId: string
  readonly accounts: readonly OrchestratorV2SolanaAccountMeta[]
  readonly data: string
  readonly lookupTables?: readonly string[]
}

export interface OrchestratorV2SvmLeg {
  readonly type: 'svm'
  readonly chainId: `solana:${string}`
  readonly instructions: readonly OrchestratorV2SolanaInstruction[]
  readonly validUntil: {
    readonly unixSeconds: number
    readonly slot?: string
  }
}

export type OrchestratorV2Leg = OrchestratorV2EvmLeg | OrchestratorV2SvmLeg

export interface OrchestratorV2Intent {
  readonly intentId: bigint
  readonly quoteId?: string
  readonly leg: OrchestratorV2Leg
}

export interface OrchestratorV2IntentSubmission {
  readonly traceId: string
  readonly intentId: bigint
}
