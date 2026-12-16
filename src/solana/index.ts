/**
 * Solana helpers, cluster descriptors, and Solana-specific types.
 * @module
 */
// biome-ignore lint/performance/noBarrelFile: published solana subpath
export { createSolanaSwigId } from '../accounts/solana/address'
export {
  addEcdsaKey,
  addPasskey,
  removeEcdsaKey,
  removePasskey,
} from '../actions/solana'
export type { SolanaStandaloneAccount } from '../api/account'
export type {
  SolanaAccountMeta,
  SolanaAddress,
  SolanaChain,
  SolanaInstruction,
  SolanaInstructionInput,
  SolanaProgramInstruction,
} from '../chains/non-evm'
export { solanaAddress, solanaDevnet, solanaMainnet } from '../chains/non-evm'
export type { SolanaAuthorityDisclosure } from '../clients/orchestrator/public'
export type {
  SolanaAccountConfig,
  SolanaAuthorityChange,
  SolanaAuthorityKey,
  SolanaAuthorityPermission,
  SolanaManagedAccountConfig,
  SolanaOwner,
  SolanaReceiverAccountConfig,
  SolanaStandaloneAccountConfig,
} from '../config/account'
