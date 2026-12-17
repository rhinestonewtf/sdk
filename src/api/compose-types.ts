import type {
  Address,
  Hash,
  Hex,
  SignableMessage,
  TypedDataDefinition,
} from 'viem'
import type { EvmChainReference } from '../chains/types'
import type { OrchestratorV2Port } from '../clients/orchestrator-v2/port'
import type { IntentExecutionPort, RpcPort } from '../clients/rpc/port'
import type {
  AccountInvocationContext,
  ResolvedSdkConfig,
} from '../config/resolved'
import type {
  IntentExecutorLegCall,
  IntentExecutorOperationInput,
  PreparedIntentExecutorOperation,
} from '../execution/operation'
import type { SignedIntentExecution } from '../execution/submission'
import type { ClockPort, SubmittedIntentExecution } from '../execution/tracking'
import type {
  Session,
  SessionDetails,
  SessionDetailsOptions,
} from '../modules/validators/smart-sessions/types'
import type { Erc1271Signer } from '../signing/erc1271'
import type { SignerInvocationPort, SigningTranscript } from '../signing/types'

export interface CoreDependencies {
  readonly orchestratorV2?: OrchestratorV2Port
  readonly rpc: RpcPort
  readonly intentExecutions: IntentExecutionPort
  readonly signerInvoker?: SignerInvocationPort
  readonly clock: ClockPort
}

export interface AccountWorkflows<CompatibilityConfig = unknown> {
  readonly getAddress: (
    context: AccountInvocationContext<CompatibilityConfig>,
    chain: import('../chains/types').EvmChainReference,
  ) => import('viem').Address
  readonly signMessage: (
    context: AccountInvocationContext<CompatibilityConfig>,
    input: {
      readonly message: SignableMessage
      readonly chain: import('../chains/types').EvmChainReference
      readonly signers?: Erc1271Signer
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
      readonly signers?: Erc1271Signer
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
  readonly getInitData: (
    context: AccountInvocationContext<CompatibilityConfig>,
  ) => { readonly factory: Address; readonly factoryData: Hex }
  readonly isDeployed: (
    context: AccountInvocationContext<CompatibilityConfig>,
    chain: EvmChainReference,
  ) => Promise<boolean>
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

export interface AccountComposition<CompatibilityConfig = unknown> {
  readonly context: AccountInvocationContext<CompatibilityConfig>
  readonly workflows: AccountWorkflows<CompatibilityConfig>
}

export interface CoreComposition<CompatibilityConfig = unknown> {
  readonly config: ResolvedSdkConfig
  readonly createAccount: (
    context: AccountInvocationContext<CompatibilityConfig>,
  ) => AccountComposition<CompatibilityConfig>
}
