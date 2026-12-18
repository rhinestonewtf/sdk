import type { SolanaAddress } from '../../chains/non-evm'

export type SolanaCommitment = 'confirmed' | 'finalized'

export interface SolanaAccountData {
  readonly owner: string
  readonly data: Uint8Array
}

export interface SolanaSignatureInfo {
  readonly signature: string
  readonly slot: bigint
  readonly failed: boolean
}

export interface SolanaTransactionInstruction {
  readonly programId: string
  readonly data: Uint8Array
}

export interface SolanaRpcReader {
  readonly getSlot: (commitment: SolanaCommitment) => Promise<bigint>
  readonly getAccount: (
    address: SolanaAddress,
    commitment: SolanaCommitment,
  ) => Promise<SolanaAccountData | undefined>
  readonly getSignatures: (
    address: SolanaAddress,
    query: {
      readonly commitment: SolanaCommitment
      readonly limit: number
      readonly before?: string
    },
  ) => Promise<readonly SolanaSignatureInfo[]>
  readonly getInstructions: (
    signature: string,
    commitment: SolanaCommitment,
  ) => Promise<readonly SolanaTransactionInstruction[] | undefined>
}

export interface SolanaRpcPort {
  readonly forChain: (chain: `solana:${string}`) => SolanaRpcReader
}
