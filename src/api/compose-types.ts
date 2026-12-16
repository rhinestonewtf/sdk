import type {
  Address,
  Hash,
  Hex,
  SignableMessage,
  SignedAuthorization,
  TypedDataDefinition,
} from 'viem'
import type { ChainReference, EvmChainReference } from '../chains/types'
import type { BundlerPort } from '../clients/bundler/port'
import type { OrchestratorPort } from '../clients/orchestrator/port'
import type {
  SigningProof,
  SigningRequest,
} from '../clients/orchestrator/public'
import type {
  OrchestratorAppFeeBalances,
  OrchestratorPortfolio,
} from '../clients/orchestrator/types'
import type { OrchestratorV2Port } from '../clients/orchestrator-v2/port'
import type { PaymasterPort } from '../clients/paymaster/port'
import type { IntentExecutionPort, RpcPort } from '../clients/rpc/port'
import type {
  AccountInvocationContext,
  ResolvedSdkConfig,
} from '../config/resolved'
import type { SessionValidation } from '../modules/validators/smart-sessions/refusals'
import type {
  Session,
  SessionDefinition,
  SessionDetails,
  SessionDetailsOptions,
} from '../modules/validators/smart-sessions/types'
import type { IndependentOwnerSignature } from '../signing/intent-plans/independent'
import type {
  OwnerSignerSelection,
  SignerInvocationPort,
  SigningTranscript,
} from '../signing/types'
import type {
  SignedIntentExecution,
  SubmittedIntentExecution,
} from '../transactions/intents/execution'
import type {
  IntentExecutorLegCall,
  IntentExecutorOperationInput,
  PreparedIntentExecutorOperation,
} from '../transactions/intents/executor-operation'
import type {
  PreparedSolanaIntent,
  SignedSolanaIntent,
  SolanaEvmExecution,
  SolanaTransferInput,
} from '../transactions/intents/solana'
import type {
  PreparedSolanaDeployment,
  SolanaDeploymentInput,
} from '../transactions/intents/solana-deployment'
import type {
  IndexedProofContribution,
  IntentInput,
  IntentSessionSelection,
  IntentStatus,
  IntentStatusOptions,
  PreparedIntent,
  SignedIntent,
  SubmittedIntent,
} from '../transactions/intents/types'
import type {
  PreparedUserOperation,
  SignedUserOperation,
  SubmittedUserOperation,
  UserOperationInput,
  UserOperationStatus,
} from '../transactions/user-operations/types'

export interface ClockPort {
  readonly now: () => number
  readonly sleep: (milliseconds: number) => Promise<void>
  readonly timeout: <T>(
    promise: Promise<T>,
    milliseconds: number,
    error: () => Error,
  ) => Promise<T>
}

export interface CoreDependencies {
  readonly orchestrator: OrchestratorPort
  readonly orchestratorV2?: OrchestratorV2Port
  readonly rpc: RpcPort
  readonly intentExecutions: IntentExecutionPort
  readonly bundler?: BundlerPort
  readonly paymaster?: PaymasterPort
  readonly signerInvoker?: SignerInvocationPort
  readonly clock: ClockPort
}

export type AccountDependencyResolver<CompatibilityConfig = unknown> = (
  context: AccountInvocationContext<CompatibilityConfig>,
) => CoreDependencies

export interface ProjectWorkflows {
  readonly getIntentStatus: (
    intentId: string,
    options?: IntentStatusOptions,
  ) => Promise<IntentStatus>
  readonly splitIntents: OrchestratorPort['splitIntents']
  readonly getAppFeeBalances: () => Promise<OrchestratorAppFeeBalances>
  /**
   * Note: this port takes the chain-unaware `SessionDefinition`, so `swap.via`
   * is not narrowed to the chain's venues here the way `toSession` narrows it.
   * `SwapVenueFor` falls back to allowing every venue when the chain id isn't
   * statically known, and `resolveSwapScope` rejects an undeployed venue at
   * runtime.
   */
  readonly createSession: (definition: SessionDefinition) => Promise<Session>
  readonly validateSession: (
    definition: SessionDefinition,
  ) => Promise<SessionValidation>
  /** For a managed Solana account without managed EVM capabilities. */
  readonly solana: SolanaWorkflows
  readonly waitForIntentStatus: (intentId: string) => Promise<IntentStatus>
}

export interface SolanaWorkflows {
  readonly prepareSolanaIntent: (
    input: SolanaTransferInput,
  ) => Promise<PreparedSolanaIntent>
  readonly reconstructSolanaIntent: (
    input: Parameters<
      typeof import('../transactions/intents/solana').reconstructSolanaIntent
    >[0],
  ) => PreparedSolanaIntent
  readonly signSolanaIntent: (input: {
    readonly prepared: PreparedSolanaIntent
    readonly owner:
      | import('viem').Account
      | import('viem/account-abstraction').WebAuthnAccount
    readonly signEvmRequests?: (
      requests: readonly SigningRequest[],
      chainId: number,
    ) => Promise<readonly SigningProof[]>
  }) => Promise<SignedSolanaIntent>
  readonly submitSolanaIntent: (
    input: SignedSolanaIntent,
  ) => Promise<SubmittedIntent>
  readonly prepareSolanaDeployment: (
    input: SolanaDeploymentInput,
  ) => Promise<PreparedSolanaDeployment>
  readonly submitSolanaDeployment: (
    prepared: PreparedSolanaDeployment,
  ) => Promise<SubmittedIntent>
}

export interface AccountWorkflows<CompatibilityConfig = unknown>
  extends SolanaWorkflows {
  readonly getAddress: (
    context: AccountInvocationContext<CompatibilityConfig>,
    chain: import('../chains/types').EvmChainReference,
  ) => import('viem').Address
  /**
   * Resolves compatible Solana-origin destination calls against the managed
   * EVM account and projects that account on the delivery chain.
   */
  readonly resolveSolanaEvmDestination: (
    context: AccountInvocationContext<CompatibilityConfig>,
    input: {
      readonly chain: EvmChainReference
      readonly calls: IntentInput<CompatibilityConfig>['calls']
      readonly eip7702InitSignature?: Hex
    },
  ) => Promise<Omit<SolanaEvmExecution, 'gasLimit'>>
  readonly signMessage: (
    context: AccountInvocationContext<CompatibilityConfig>,
    input: {
      readonly message: SignableMessage
      readonly chain: import('../chains/types').EvmChainReference
      readonly signers?: OwnerSignerSelection | IntentSessionSelection
    },
  ) => Promise<{
    readonly signature: Hex
    readonly transcript: SigningTranscript
  }>
  readonly signTypedData: (
    context: AccountInvocationContext<CompatibilityConfig>,
    input: {
      readonly typedData: TypedDataDefinition
      readonly chain: import('../chains/types').EvmChainReference
      readonly signers?: OwnerSignerSelection | IntentSessionSelection
    },
  ) => Promise<{
    readonly signature: Hex
    readonly transcript: SigningTranscript
  }>
  readonly signEip7702InitData: (
    context: AccountInvocationContext<CompatibilityConfig>,
  ) => Promise<{
    readonly signature: Hex
    readonly transcript: SigningTranscript
  }>
  readonly signAuthorizations: (
    context: AccountInvocationContext<CompatibilityConfig>,
    input: {
      readonly chains: readonly import('../chains/types').ChainReference[]
      readonly eip7702InitSignature?: Hex
    },
  ) => Promise<{
    readonly authorizations: readonly SignedAuthorization[]
    readonly transcript?: SigningTranscript
  }>
  readonly prepareExecution: (
    context: AccountInvocationContext<CompatibilityConfig>,
    input: IntentExecutorOperationInput,
  ) => Promise<PreparedIntentExecutorOperation>
  readonly signExecution: (
    context: AccountInvocationContext<CompatibilityConfig>,
    prepared: PreparedIntentExecutorOperation,
  ) => Promise<IntentExecutorLegCall>
  readonly submitExecution: (
    context: AccountInvocationContext<CompatibilityConfig>,
    signed: SignedIntentExecution,
    replace?: () => Promise<SignedIntentExecution>,
  ) => Promise<SubmittedIntentExecution>
  readonly waitForExecution: (
    context: AccountInvocationContext<CompatibilityConfig>,
    submitted: SubmittedIntentExecution,
    timeout?: number,
  ) => Promise<{ readonly transactionHash: Hash }>
  readonly prepareIntent: (
    context: AccountInvocationContext<CompatibilityConfig>,
    input: IntentInput<CompatibilityConfig>,
  ) => Promise<PreparedIntent<CompatibilityConfig>>
  readonly signIntent: (
    context: AccountInvocationContext<CompatibilityConfig>,
    input: PreparedIntent<CompatibilityConfig>,
  ) => Promise<{
    readonly intent: SignedIntent<CompatibilityConfig>
    readonly transcript: SigningTranscript
  }>
  readonly signIntentAsOwner: (
    context: AccountInvocationContext<CompatibilityConfig>,
    input: PreparedIntent<CompatibilityConfig>,
    selection: {
      readonly signerId: string
      readonly validatorId?: number | Hex
    },
  ) => Promise<IndependentOwnerSignature>
  readonly assembleIntent: (
    context: AccountInvocationContext<CompatibilityConfig>,
    input: PreparedIntent<CompatibilityConfig>,
    signatures: readonly IndependentOwnerSignature[],
    options?: { readonly proofs?: readonly IndexedProofContribution[] },
  ) => Promise<SignedIntent<CompatibilityConfig>>
  readonly submitIntent: (
    context: AccountInvocationContext<CompatibilityConfig>,
    input: SignedIntent<CompatibilityConfig>,
  ) => Promise<SubmittedIntent>
  readonly sendIntent: (
    context: AccountInvocationContext<CompatibilityConfig>,
    input: IntentInput<CompatibilityConfig>,
  ) => Promise<SubmittedIntent>
  readonly waitForIntentStatus: (
    context: AccountInvocationContext<CompatibilityConfig>,
    intentId: string,
  ) => Promise<IntentStatus>
  readonly prepareUserOperation: (
    context: AccountInvocationContext<CompatibilityConfig>,
    input: UserOperationInput<CompatibilityConfig>,
  ) => Promise<PreparedUserOperation<CompatibilityConfig>>
  readonly signUserOperation: (
    context: AccountInvocationContext<CompatibilityConfig>,
    input: PreparedUserOperation<CompatibilityConfig>,
  ) => Promise<SignedUserOperation<CompatibilityConfig>>
  readonly submitUserOperation: (
    context: AccountInvocationContext<CompatibilityConfig>,
    input: SignedUserOperation<CompatibilityConfig>,
  ) => Promise<SubmittedUserOperation>
  readonly sendUserOperation: (
    context: AccountInvocationContext<CompatibilityConfig>,
    input: UserOperationInput<CompatibilityConfig>,
  ) => Promise<SubmittedUserOperation>
  readonly getUserOperationStatus: (
    context: AccountInvocationContext<CompatibilityConfig>,
    input: SubmittedUserOperation,
  ) => Promise<UserOperationStatus>
  readonly waitForUserOperationStatus: (
    context: AccountInvocationContext<CompatibilityConfig>,
    input: SubmittedUserOperation,
  ) => Promise<UserOperationStatus>
  readonly reconstructPreparedUserOperation: (
    context: AccountInvocationContext<CompatibilityConfig>,
    input: {
      readonly chain: EvmChainReference
      readonly operation: PreparedUserOperation<CompatibilityConfig>['operation']
      readonly signers?: OwnerSignerSelection
    },
  ) => Promise<PreparedUserOperation<CompatibilityConfig>>
  readonly reconstructSignedUserOperation: (
    context: AccountInvocationContext<CompatibilityConfig>,
    input: {
      readonly chain: EvmChainReference
      readonly operation: PreparedUserOperation<CompatibilityConfig>['operation']
      readonly signature: Hex
      readonly signers?: OwnerSignerSelection
    },
  ) => Promise<SignedUserOperation<CompatibilityConfig>>
  readonly getPortfolio: (
    context: AccountInvocationContext<CompatibilityConfig>,
    onTestnets?: boolean,
  ) => Promise<OrchestratorPortfolio>
  readonly getInitData: (
    context: AccountInvocationContext<CompatibilityConfig>,
  ) => { readonly factory: Address; readonly factoryData: Hex }
  readonly isDeployed: (
    context: AccountInvocationContext<CompatibilityConfig>,
    chain: EvmChainReference,
  ) => Promise<boolean>
  readonly deploy: (
    context: AccountInvocationContext<CompatibilityConfig>,
    chain: EvmChainReference,
    options?: {
      readonly sponsored?: boolean
      readonly sourceToken?: Address
      readonly eip7702InitSignature?: Hex
    },
  ) => Promise<boolean>
  readonly setup: (
    context: AccountInvocationContext<CompatibilityConfig>,
    chain: EvmChainReference,
    options?: { readonly sourceToken?: Address },
  ) => Promise<boolean>
  readonly getTransactionMessages: (
    prepared: PreparedIntent<CompatibilityConfig>,
  ) => IntentMessages
  readonly reconstructPreparedIntent: (
    context: AccountInvocationContext<CompatibilityConfig>,
    input: {
      readonly traceId: string
      readonly quote: PreparedIntent<CompatibilityConfig>['quote']
      readonly quotes: PreparedIntent<CompatibilityConfig>['quotes']
      readonly request: PreparedIntent<CompatibilityConfig>['request']
      readonly approvalInput: PreparedIntent<CompatibilityConfig>['intentInput']
      readonly intentInput: IntentInput<CompatibilityConfig>
    },
  ) => Promise<PreparedIntent<CompatibilityConfig>>
  readonly signIntentFromRequests: (
    context: AccountInvocationContext<CompatibilityConfig>,
    input: {
      readonly signingRequests: IntentMessages
      readonly targetChain: ChainReference
      readonly signers?: OwnerSignerSelection | IntentSessionSelection
    },
  ) => Promise<{
    readonly proofs: readonly SigningProof[]
    readonly transcript: SigningTranscript
  }>
  readonly signRequestedDelegations: (
    context: AccountInvocationContext<CompatibilityConfig>,
    prepared: PreparedIntent<CompatibilityConfig>,
  ) => Promise<IndexedProofContribution[]>
  readonly getOwners: (
    context: AccountInvocationContext<CompatibilityConfig>,
    chain: EvmChainReference,
  ) => Promise<{
    readonly accounts: readonly Address[]
    readonly threshold: number
  } | null>
  readonly getValidators: (
    context: AccountInvocationContext<CompatibilityConfig>,
    chain: EvmChainReference,
  ) => Promise<readonly Address[]>
  readonly getExecutors: (
    context: AccountInvocationContext<CompatibilityConfig>,
    chain: EvmChainReference,
  ) => Promise<readonly Address[]>
  readonly getSessionDetails: (
    context: AccountInvocationContext<CompatibilityConfig>,
    sessions: readonly Session[],
    options?: SessionDetailsOptions,
  ) => Promise<SessionDetails>
  readonly isSessionEnabled: (
    context: AccountInvocationContext<CompatibilityConfig>,
    session: Session,
  ) => Promise<boolean>
  readonly signEnableSession: (
    context: AccountInvocationContext<CompatibilityConfig>,
    details: SessionDetails,
  ) => Promise<Hex>
}

/** A quote's ordered signing requests. */
export type IntentMessages = readonly SigningRequest[]

export interface AccountComposition<CompatibilityConfig = unknown> {
  readonly context: AccountInvocationContext<CompatibilityConfig>
  readonly workflows: AccountWorkflows<CompatibilityConfig>
}

export interface CoreComposition<CompatibilityConfig = unknown> {
  readonly config: ResolvedSdkConfig
  readonly project: ProjectWorkflows
  readonly createAccount: (
    context: AccountInvocationContext<CompatibilityConfig>,
  ) => AccountComposition<CompatibilityConfig>
}

export type CoreCompositionFactory<CompatibilityConfig = unknown> = (
  config: ResolvedSdkConfig,
  dependencies: CoreDependencies,
) => CoreComposition<CompatibilityConfig>
