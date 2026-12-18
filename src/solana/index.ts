/**
 * Solana helpers, cluster descriptors, and Solana-specific types.
 * @module
 */
// biome-ignore lint/performance/noBarrelFile: published solana subpath
export { createSolanaSwigId } from '../accounts/solana/address'
export type {
  ManagedSolanaAccount,
  SolanaStandaloneAccount,
} from '../api/account'
export type {
  SolanaAccountMeta,
  SolanaAddress,
  SolanaChain,
  SolanaInstruction,
  SolanaInstructionInput,
  SolanaProgramInstruction,
} from '../chains/non-evm'
export { solanaAddress, solanaDevnet, solanaMainnet } from '../chains/non-evm'
export type {
  SolanaAccountConfig,
  SolanaManagedAccountConfig,
  SolanaOwner,
  SolanaReceiverAccountConfig,
  SolanaStandaloneAccountConfig,
} from '../config/account'
export type {
  PreparedSolanaExecution,
  SignedSolanaExecution,
  SolanaExecutionInput,
  SolanaExecutionReceipt,
  SubmittedSolanaExecution,
} from '../execution/solana-types'
