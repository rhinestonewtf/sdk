import type { Address, Hex } from 'viem'

/** One call an EVM leg runs. Calls run in order. */
export interface OrchestratorV2EvmCall {
  readonly to: Address
  readonly data: Hex
}

export interface OrchestratorV2EvmLeg {
  readonly type: 'evm'
  readonly chainId: `eip155:${number}`
  /** At least one. */
  readonly calls: readonly OrchestratorV2EvmCall[]
}

export interface OrchestratorV2SolanaAccountMeta {
  /** Base58. */
  readonly pubkey: string
  readonly isSigner: boolean
  readonly isWritable: boolean
}

export interface OrchestratorV2SolanaInstruction {
  /** Base58. */
  readonly programId: string
  readonly accounts: readonly OrchestratorV2SolanaAccountMeta[]
  /** Base64. */
  readonly data: string
  /** Address lookup tables, base58. */
  readonly lookupTables?: readonly string[]
}

export interface OrchestratorV2SvmLeg {
  readonly type: 'svm'
  /** A supported cluster: Solana mainnet or devnet. */
  readonly chainId: `solana:${string}`
  /** At least one. */
  readonly instructions: readonly OrchestratorV2SolanaInstruction[]
  readonly validUntil: {
    readonly unixSeconds: number
    /** Decimal slot. */
    readonly slot?: string
  }
}

export type OrchestratorV2Leg = OrchestratorV2EvmLeg | OrchestratorV2SvmLeg

export interface OrchestratorV2Intent {
  /** Chosen by the caller, a uint256; a repeated id is refused. */
  readonly intentId: bigint
  readonly quoteId?: string
  readonly leg: OrchestratorV2Leg
}

export interface OrchestratorV2IntentSubmission {
  /** `x-trace-id` of the response, or `''`. */
  readonly traceId: string
  readonly intentId: bigint
}
