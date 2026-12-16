import type {
  Address,
  Chain,
  HashTypedDataParameters,
  Hex,
  SignableMessage,
  TypedData,
  TypedDataDefinition,
} from 'viem'
import { isAddressEqual } from 'viem'
import type { UserOperationReceipt } from 'viem/account-abstraction'
import { publicKeyToAddress } from 'viem/utils'
import {
  asSwigNamespace,
  locateSwig,
  locateSwigWallet,
  MANAGED_SWIG_NAMESPACES,
} from '../accounts/solana/address'
import { compressedCurvePoint } from '../accounts/solana/keys'
import { compressP256PublicKey } from '../accounts/solana/passkey'
import { toEvmChainReference } from '../chains/caip2'
import { getChainById } from '../chains/catalog'
import type { SolanaAddress } from '../chains/non-evm'
import type { Portfolio } from '../clients/orchestrator/public'
import type { OrchestratorSwigInitData } from '../clients/orchestrator/types'
import type {
  CallInput,
  EvmAccountConfig,
  RhinestoneAccountConfig,
  Session,
  SignerSet,
  SolanaManagedAccountConfig,
  SolanaOwner,
  SolanaStandaloneAccountConfig,
  UserOperationTransaction,
} from '../config/account'
import type { LegacyAccountConfig } from '../config/legacy'
import { materializeAccountInvocationContext } from '../config/resolve'
import type {
  AccountInvocationContext,
  ResolvedSdkConfig,
} from '../config/resolved'
import {
  AccountVmNotConfiguredError,
  InvalidAccountConfigError,
} from '../errors/capability'
import { createAccountExecution, normalizeCall } from '../execution/account'
import type {
  ExecutionInput,
  ExecutionReceipt,
  PreparedExecution,
  SignedExecution,
  SubmitExecutionOptions,
  SubmittedExecution,
  WaitForExecutionOptions,
} from '../execution/types'
import type {
  SessionDetails,
  SessionDetailsOptions,
} from '../modules/validators/smart-sessions/types'
import type { OwnerSignerSelection } from '../signing/types'
import type {
  PreparedUserOperation,
  PreparedUserOperationData,
  SignedUserOperationData,
  UserOperationResult,
} from '../transactions/user-operations/types'
import type { CoreComposition } from './compose-types'
import {
  adaptSignerSelection,
  adaptUserOperationSignerSelection,
} from './signer-selection'

type Compat = LegacyAccountConfig<unknown>

type AccountVm = 'evm' | 'solana'
type DefaultAccountConfig = Readonly<{ evm: EvmAccountConfig }>
type ConfiguredVm<C> = Extract<keyof C, AccountVm>
type NativeAddress<Vm extends AccountVm> = Vm extends 'evm'
  ? Address
  : SolanaAddress
type RequiredBranch<C, Vm extends AccountVm> = [C] extends [
  Readonly<Record<Vm, infer Branch>>,
]
  ? Branch
  : never
type HasManagedEvm<C> = [RequiredBranch<C, 'evm'>] extends [never]
  ? false
  : [RequiredBranch<C, 'evm'>] extends [EvmAccountConfig]
    ? true
    : false
type HasManagedSolana<C> = [RequiredBranch<C, 'solana'>] extends [never]
  ? false
  : [RequiredBranch<C, 'solana'>] extends [SolanaManagedAccountConfig]
    ? true
    : false
/** The captured configuration: a managed Solana entry always names its Swig. */
type CapturedConfig<C> = HasManagedSolana<C> extends true
  ? C & { readonly solana: { readonly swig: SolanaAddress } }
  : C

/** Address access shared by every account handle. */
export interface RhinestoneAccountBase<
  C extends RhinestoneAccountConfig = DefaultAccountConfig,
> {
  /**
   * Captured composite configuration. VM membership is shallowly immutable.
   * A managed Solana entry names its Swig as `solana.swig`, the one derived
   * from the owner when the configuration names none; save it to use that
   * Swig with another key.
   */
  config: Readonly<CapturedConfig<C>>
  /**
   * Get the native address for a configured VM.
   *
   * `'evm'` selects an EVM hex address; `'solana'` selects a native Solana
   * address. Address-only receivers support this read, not managed signing.
   * With a concrete config the configured VM's address is guaranteed; widened
   * configuration types can include `undefined` in the return type.
   * @param vm Configured VM to read
   * @returns The account or receiver address in that VM's native format
   * @example
   * ```ts
   * // An account with a configured EVM entry.
   * const address = account.getAddress('evm')
   * ```
   * @example
   * ```ts
   * // An account with a configured Solana entry.
   * const address = account.getAddress('solana')
   * ```
   * @throws AccountVmNotConfiguredError when a widened input names an absent VM
   */
  getAddress<const Vm extends ConfiguredVm<C>>(
    vm: Vm,
  ): C extends Readonly<Record<Vm, unknown>>
    ? NativeAddress<Vm>
    : NativeAddress<Vm> | undefined
}

/**
 * A managed Solana account without a managed EVM account.
 *
 * It may carry an address-only EVM receiver.
 */
export interface SolanaStandaloneAccount<
  C extends RhinestoneAccountConfig = Readonly<{
    solana: SolanaStandaloneAccountConfig
  }>,
> extends RhinestoneAccountBase<C> {}

/** Full EVM management, signing, UserOperation and account-read capabilities. */
export interface ManagedEvmAccount<
  C extends RhinestoneAccountConfig = DefaultAccountConfig,
> {
  /** The captured composite account configuration. */
  config: Readonly<CapturedConfig<C>>
  /**
   * Prepare sponsored same-chain calls for local signing without requesting a quote.
   *
   * Install IntentExecutor on the deployed or delegated Nexus account first.
   * @param input Ordered calls with zero native value and an optional sudo session grant.
   * @returns The operation digest, nonce and signed expiry, when supported.
   * @example
   * ```ts
   * const prepared = await account.prepareExecution({ chain: base, calls: [{ to: token, data }] })
   * ```
   * @see {@link signExecution}
   */
  prepareExecution(input: ExecutionInput): Promise<PreparedExecution>
  /**
   * Sign a prepared execution and encode its IntentExecutor call.
   * @param prepared The original handle from this account's `prepareExecution`.
   * @returns Relay calldata and the intent ID to use as its nonce.
   * @example
   * ```ts
   * const signed = await account.signExecution(prepared)
   * ```
   * @see {@link prepareExecution}
   */
  signExecution(prepared: PreparedExecution): Promise<SignedExecution>
  /**
   * Submit a signed execution for sponsored relay.
   *
   * Sends `signed.call` to the Rhinestone orchestrator, which relays it on the
   * execution's chain, and returns the handle `waitForExecution` tracks.
   * Submission never signs. It is available only in the development environment
   * (`useDevContracts: true`) for now.
   *
   * Only `IntentRejectedError` proves the execution was not stored. After any
   * other failure it can still run until it expires, so never sign a replacement
   * before then. Pass `replace` to let the SDK do that safely: after
   * `IntentSubmissionFailedError` or a timed-out request, it waits until a
   * finalized block is past the signed expiry with no execution found (about
   * 20 minutes on rollups, at most one hour), then calls `replace` once and
   * submits its result. If the original execution runs instead, the returned
   * handle tracks it. An execution without an expiry is never replaced.
   * @param signed The unchanged result of this account's `signExecution`
   * @param options `replace` to sign a replacement once that is safe
   * @returns The submitted execution to pass to `waitForExecution`
   * @throws IntentRejectedError when the orchestrator refuses the execution; nothing was stored
   * @throws IntentIdConflictError when this execution was already submitted; wait on that submission instead
   * @throws IntentSubmissionFailedError when the execution was stored but not relayed; it can still run until it expires
   * @throws UnsupportedAccountCapabilityError when `signed`, or the result of `replace`, is not an unchanged `signExecution` result of this account instance, `replace` returned the same intent ID or another chain, or the SDK runs in production
   * @example
   * ```ts
   * const submitted = await account.submitExecution(signed)
   * const { transactionHash } = await account.waitForExecution(submitted)
   * ```
   * @example
   * ```ts
   * const sign = async () =>
   *   account.signExecution(await account.prepareExecution({ chain, calls }))
   * const submitted = await account.submitExecution(await sign(), { replace: sign })
   * ```
   * @see {@link signExecution}
   * @see {@link waitForExecution}
   */
  submitExecution(
    signed: SignedExecution,
    options?: SubmitExecutionOptions,
  ): Promise<SubmittedExecution>
  /**
   * Check whether the account is deployed on a given chain.
   * @param chain Chain to check
   * @returns `true` if the account is deployed, `false` otherwise
   */
  isDeployed(chain: Chain): Promise<boolean>
  /**
   * Get the account initialization data, used to deploy the account onchain.
   * @returns The factory address and factory data
   */
  getInitData(): { factory: Address; factoryData: Hex }
  /**
   * Prepare and sign the EIP-7702 account initialization data.
   * @returns The init data signature
   */
  signEip7702InitData(): Promise<Hex>
  /**
   * Sign a message (EIP-191).
   *
   * The example uses the viem `base` chain and configured account signers;
   * the required third argument must be explicit `undefined` for defaults.
   * @param message Message to sign
   * @param chain Chain to sign the message for
   * @param signers Signers to use, or `undefined` for the account default
   * @returns The signature
   * @example
   * ```ts
   * const signature = await account.signMessage('Hello', base, undefined)
   * ```
   * @see {@link signTypedData} to sign EIP-712 typed data
   */
  signMessage(
    message: SignableMessage,
    chain: Chain,
    signers: SignerSet | undefined,
  ): Promise<Hex>
  /**
   * Sign typed data (EIP-712).
   *
   * The example uses the viem `base` chain and configured account signers;
   * the required third argument must be explicit `undefined` for defaults.
   * @param parameters Typed-data parameters
   * @param chain Chain to sign the typed data for
   * @param signers Signers to use, or `undefined` for the account default
   * @returns The signature
   * @example
   * ```ts
   * const signature = await account.signTypedData({
   *   domain: { name: 'Example', version: '1', chainId: base.id },
   *   types: { Greeting: [{ name: 'message', type: 'string' }] },
   *   primaryType: 'Greeting',
   *   message: { message: 'Hello' },
   * }, base, undefined)
   * ```
   * @see {@link signMessage} to sign an EIP-191 message
   */
  signTypedData<
    typedData extends TypedData | Record<string, unknown> = TypedData,
    primaryType extends keyof typedData | 'EIP712Domain' = keyof typedData,
  >(
    parameters: HashTypedDataParameters<typedData, primaryType>,
    chain: Chain,
    signers: SignerSet | undefined,
  ): Promise<Hex>
  /**
   * Prepare a user operation for signing.
   * @param transaction User operation to prepare
   * @returns The prepared user operation data
   * @see {@link signUserOperation} to sign the prepared user operation
   * @see {@link submitUserOperation} to submit the signed user operation
   * @see {@link sendUserOperation} to prepare, sign, and submit in one call
   */
  prepareUserOperation(
    transaction: UserOperationTransaction,
  ): Promise<PreparedUserOperationData>
  /**
   * Sign a prepared user operation.
   * @param preparedUserOperation Prepared user operation data
   * @returns The signed user operation data
   * @see {@link prepareUserOperation} to prepare the user operation data for signing
   * @see {@link submitUserOperation} to submit the signed user operation
   */
  signUserOperation(
    preparedUserOperation: PreparedUserOperationData,
  ): Promise<SignedUserOperationData>
  /**
   * Submit a signed user operation.
   * @param signedUserOperation Signed user operation data
   * @returns The user operation result (a UserOp hash)
   * @see {@link signUserOperation} to sign the user operation data
   * @see {@link waitForExecution} to wait for the user operation to execute onchain
   */
  submitUserOperation(
    signedUserOperation: SignedUserOperationData,
  ): Promise<UserOperationResult>
  /**
   * Prepare, sign, and submit a user operation in a single call.
   * @param transaction User operation to send
   * @returns The user operation result (a UserOp hash)
   * @see {@link waitForExecution} to wait for the user operation to execute onchain
   */
  sendUserOperation(
    transaction: UserOperationTransaction,
  ): Promise<UserOperationResult>
  /**
   * Wait for a submitted UserOperation receipt.
   *
   * `userOperationResult` comes from `submitUserOperation` or `sendUserOperation`.
   * An unsuccessful execution can still return a receipt; inspect `success`
   * rather than expecting every execution failure to reject.
   * @param result The submitted UserOperation result
   * @returns The bundler's UserOperation receipt, including its success flag
   * @example
   * ```ts
   * const receipt = await account.waitForExecution(userOperationResult)
   * console.log(receipt.success)
   * ```
   */
  waitForExecution(result: UserOperationResult): Promise<UserOperationReceipt>
  /**
   * Wait for a submitted execution to run onchain.
   *
   * Reads the execution's `IntentExecuted` event through the configured RPC
   * provider, from the block it was submitted at through the latest block.
   * Success is reported as soon as the event appears there. Expiry is
   * reported only once a finalized block is past the signed expiry and a
   * complete scan found no event, so it is final and safe to re-sign.
   *
   * Finalized blocks lag the latest by about 16 to 20 minutes on rollups, so
   * with the default three-minute `timeout` a dropped execution usually ends
   * in `WaitForExecutionTimeoutError`. The execution can then still run: wait
   * again, or pass a longer `timeout` for a definitive answer.
   * @param submitted The handle returned by this account's `submitExecution`
   * @param options `timeout` in milliseconds, three minutes by default
   * @returns The hash of the transaction that ran the execution
   * @throws ExecutionExpiredError when the signed expiry is final without the execution running
   * @throws WaitForExecutionTimeoutError when `timeout` elapsed first
   * @example
   * ```ts
   * const receipt = await account.waitForExecution(submitted)
   * console.log(receipt.transactionHash)
   * ```
   */
  waitForExecution(
    submitted: SubmittedExecution,
    options?: WaitForExecutionOptions,
  ): Promise<ExecutionReceipt>
  /**
   * Get the native address for a configured VM.
   *
   * `'evm'` selects an EVM hex address; `'solana'` selects a native Solana
   * address. Address-only receivers support this read, not managed signing.
   * With a concrete config the configured VM's address is guaranteed; widened
   * configuration types can include `undefined` in the return type.
   * @param vm Configured VM to read
   * @returns The account or receiver address in that VM's native format
   * @throws AccountVmNotConfiguredError when a widened input names an absent VM
   */
  getAddress<const Vm extends ConfiguredVm<C>>(
    vm: Vm,
  ): C extends Readonly<Record<Vm, unknown>>
    ? NativeAddress<Vm>
    : NativeAddress<Vm> | undefined
  /**
   * Get the account's EVM token balances across chains.
   *
   * This read uses the managed EVM address; it does not include Solana balances,
   * address-only receivers, or HyperCore positions.
   * @param onTestnets Whether to query testnet balances (default is `false`)
   * @returns The account balances
   */
  getPortfolio(onTestnets?: boolean): Promise<Portfolio>
  /**
   * Resolve the smart-session details for a set of sessions.
   * Refuses an already-enabled lifetime-budget session unless resetting its
   * budget is explicitly allowed. Nonce and enabled state are read together.
   * @param sessions Persisted resolved sessions to enable
   * @param options Explicit consent to reset an enabled session's lifetime budget
   * @returns The resolved session details to pass to `signEnableSession`
   */
  getSessionDetails(
    sessions: Session[],
    options?: SessionDetailsOptions,
  ): Promise<SessionDetails>
  /**
   * Check whether a smart session is enabled on the account.
   * @param session Session to check
   * @returns `true` if the session is enabled
   */
  isSessionEnabled(session: Session): Promise<boolean>
  /**
   * Sign the data required to enable a smart session.
   * @param details Session details to enable
   * @returns The enable-session signature
   */
  signEnableSession(details: SessionDetails): Promise<Hex>
  /**
   * Get the account owners.
   * @remarks Only returns ECDSA owners; owners managed by other validator types are not included.
   * @param chain Chain to read the owners from
   * @returns The owner addresses and threshold, or `null` if unavailable
   */
  getOwners(chain: Chain): Promise<{
    accounts: Address[]
    threshold: number
  } | null>
  /**
   * Get the account validator modules.
   * @param chain Chain to read the validators from
   * @returns The validator module addresses
   */
  getValidators(chain: Chain): Promise<Address[]>
  /**
   * Get the account executor modules.
   * @param chain Chain to read the executors from
   * @returns The executor module addresses
   */
  getExecutors(chain: Chain): Promise<Address[]>
}

/** Account handle whose methods reflect the definitely configured capabilities. */
export type RhinestoneAccount<
  C extends RhinestoneAccountConfig = DefaultAccountConfig,
> = RhinestoneAccountBase<C> &
  (HasManagedEvm<C> extends true
    ? ManagedEvmAccount<C>
    : HasManagedSolana<C> extends true
      ? SolanaStandaloneAccount<C>
      : Readonly<Record<never, never>>)

function referenceChain(): import('../chains/types').EvmChainReference {
  // Account addresses are CREATE2 and chain-independent, so initialization only
  // needs some EVM chain reference. With no bundled chain set, use mainnet.
  return toEvmChainReference(1)
}

export function createAccountFacade<C extends RhinestoneAccountConfig>(
  compatibilityConfig: LegacyAccountConfig<unknown>,
  publicConfig: Readonly<C>,
  composition: CoreComposition<LegacyAccountConfig<unknown>>,
  swigNamed = true,
): ManagedEvmAccount<C> {
  const context = (
    method: AccountInvocationContext<LegacyAccountConfig<unknown>>['method'],
  ) =>
    materializeAccountInvocationContext(
      composition.config,
      compatibilityConfig,
      method,
    )
  const workflowsFor = (
    ctx: AccountInvocationContext<LegacyAccountConfig<unknown>>,
  ) => composition.createAccount(ctx).workflows
  const execution = createAccountExecution({
    prepare: (input) => {
      const ctx = context('prepare-intent')
      return workflowsFor(ctx).prepareExecution(ctx, input)
    },
    sign: (prepared) => {
      const ctx = context('sign-intent')
      return workflowsFor(ctx).signExecution(ctx, prepared)
    },
    submit: (signed, replace) => {
      const ctx = context('submit-intent')
      return workflowsFor(ctx).submitExecution(ctx, signed, replace)
    },
    wait: (submitted, timeout) => {
      const ctx = context('wait-for-execution')
      return workflowsFor(ctx).waitForExecution(ctx, submitted, timeout)
    },
  })
  const solana = (() => {
    const branch = publicConfig.solana
    // `attachAccount` captures a managed entry with its Swig, derived from the
    // owner when the configuration names none.
    if (!branch || !('owner' in branch) || !branch.owner || !branch.swig) {
      return undefined
    }
    const ctx = context('get-address')
    const identity = workflowsFor(ctx).getAddress(ctx, referenceChain())
    // A smart account's address differs per environment. Only a named `swig`
    // can be the wallet of the Swig that address pairs with in the other one.
    const otherCtx = swigNamed
      ? materializeAccountInvocationContext(
          composition.config,
          {
            ...compatibilityConfig,
            useDevContracts: ctx.sdk.environment === 'production',
          },
          'get-address',
        )
      : undefined
    return createSolanaOrigin({
      owner: branch.owner,
      swigAddress: branch.swig,
      walletAddress: locateSwigWallet(branch.swig).address,
      evmRecipient: identity,
      evmAddressInOtherEnvironment:
        otherCtx &&
        workflowsFor(otherCtx).getAddress(otherCtx, referenceChain()),
    })
  })()
  const account: ManagedEvmAccount<C> = {
    config: publicConfig as Readonly<CapturedConfig<C>>,
    prepareExecution: execution.prepareExecution,
    signExecution: execution.signExecution,
    submitExecution: execution.submitExecution,
    isDeployed(chain) {
      const ctx = context('is-deployed')
      return workflowsFor(ctx).isDeployed(ctx, toEvmChainReference(chain.id))
    },
    getInitData() {
      const ctx = context('get-init-data')
      return workflowsFor(ctx).getInitData(ctx)
    },
    async signEip7702InitData() {
      const ctx = context('sign-eip7702-init-data')
      const result = await workflowsFor(ctx).signEip7702InitData(ctx)
      return result.signature
    },
    async signMessage(message, chain, signers) {
      const ctx = context('sign-message')
      const result = await workflowsFor(ctx).signMessage(ctx, {
        message,
        chain: toEvmChainReference(chain.id),
        ...(signers
          ? { signers: adaptSignerSelection(ctx.account, signers) }
          : {}),
      })
      return result.signature
    },
    async signTypedData(parameters, chain, signers) {
      const ctx = context('sign-typed-data')
      const result = await workflowsFor(ctx).signTypedData(ctx, {
        typedData: parameters as unknown as TypedDataDefinition,
        chain: toEvmChainReference(chain.id),
        ...(signers
          ? { signers: adaptSignerSelection(ctx.account, signers) }
          : {}),
      })
      return result.signature
    },
    async prepareUserOperation(transaction) {
      const ctx = context('prepare-user-operation')
      const signers = userOperationSignerSelection(ctx, transaction)
      const prepared = await workflowsFor(ctx).prepareUserOperation(ctx, {
        chain: toEvmChainReference(transaction.chain.id),
        calls: transaction.calls.map((call) =>
          adaptCall(call, transaction.chain.id),
        ),
        ...(transaction.gasLimit === undefined
          ? {}
          : { gasLimit: transaction.gasLimit }),
        ...(signers ? { signers } : {}),
      })
      const data: PreparedUserOperationData = {
        userOperation:
          prepared.operation as unknown as PreparedUserOperationData['userOperation'],
        hash: prepared.hash,
        transaction,
      }
      return data
    },
    async signUserOperation(preparedUserOperation) {
      const ctx = context('sign-user-operation')
      const signers = userOperationSignerSelection(
        ctx,
        preparedUserOperation.transaction,
      )
      // Recompute from the current public operation and live owners.
      const internal = await workflowsFor(ctx).reconstructPreparedUserOperation(
        ctx,
        {
          chain: toEvmChainReference(
            preparedUserOperation.transaction.chain.id,
          ),
          operation:
            preparedUserOperation.userOperation as unknown as PreparedUserOperation<Compat>['operation'],
          ...(signers ? { signers } : {}),
        },
      )
      const signed = await workflowsFor(ctx).signUserOperation(ctx, internal)
      const data: SignedUserOperationData = {
        ...preparedUserOperation,
        signature: signed.signature,
      }
      return data
    },
    async submitUserOperation(signedUserOperation) {
      const ctx = context('submit-user-operation')
      const signers = userOperationSignerSelection(
        ctx,
        signedUserOperation.transaction,
      )
      // The public operation and top-level signature remain authoritative.
      const internal = await workflowsFor(ctx).reconstructSignedUserOperation(
        ctx,
        {
          chain: toEvmChainReference(signedUserOperation.transaction.chain.id),
          operation:
            signedUserOperation.userOperation as unknown as PreparedUserOperation<Compat>['operation'],
          signature: signedUserOperation.signature,
          ...(signers ? { signers } : {}),
        },
      )
      const submitted = await workflowsFor(ctx).submitUserOperation(
        ctx,
        internal,
      )
      return {
        type: 'userop',
        hash: submitted.hash,
        chain: submitted.chain.id,
      }
    },
    async sendUserOperation(transaction) {
      const ctx = context('send-user-operation')
      const signers = userOperationSignerSelection(ctx, transaction)
      const submitted = await workflowsFor(ctx).sendUserOperation(ctx, {
        chain: toEvmChainReference(transaction.chain.id),
        calls: transaction.calls.map((call) =>
          adaptCall(call, transaction.chain.id),
        ),
        ...(transaction.gasLimit === undefined
          ? {}
          : { gasLimit: transaction.gasLimit }),
        ...(signers ? { signers } : {}),
      })
      return {
        type: 'userop',
        hash: submitted.hash,
        chain: submitted.chain.id,
      }
    },
    waitForExecution: (async (
      result: UserOperationResult | SubmittedExecution,
      options?: WaitForExecutionOptions,
    ): Promise<UserOperationReceipt | ExecutionReceipt> => {
      if (!('type' in result)) {
        return execution.waitForExecution(result, options)
      }
      const ctx = context('wait-for-execution')
      return workflowsFor(ctx)
        .waitForUserOperationStatus(ctx, {
          type: 'userop',
          chain: toEvmChainReference(result.chain),
          hash: result.hash,
        })
        .then((status) => status.receipt as UserOperationReceipt)
    }) as unknown as ManagedEvmAccount<C>['waitForExecution'],
    getAddress: ((vm: AccountVm): Address | SolanaAddress => {
      if (vm === 'solana') {
        if (
          publicConfig.solana &&
          'address' in publicConfig.solana &&
          publicConfig.solana.address
        ) {
          return publicConfig.solana.address
        }
        if (solana) return solana.walletAddress
        throw new AccountVmNotConfiguredError('solana')
      }
      if (vm !== 'evm' || !publicConfig.evm) {
        throw new AccountVmNotConfiguredError(String(vm))
      }
      const ctx = context('get-address')
      return workflowsFor(ctx).getAddress(ctx, referenceChain())
    }) as ManagedEvmAccount<C>['getAddress'],
    getPortfolio(onTestnets = false) {
      const ctx = context('get-portfolio')
      return workflowsFor(ctx)
        .getPortfolio(ctx, onTestnets)
        .then((portfolio) => portfolio.tokens as unknown as Portfolio)
    },
    getSessionDetails(sessions, options) {
      const ctx = context('get-session-details')
      return workflowsFor(ctx).getSessionDetails(ctx, sessions, options)
    },
    isSessionEnabled(session) {
      const ctx = context('is-session-enabled')
      return workflowsFor(ctx).isSessionEnabled(ctx, session)
    },
    signEnableSession(details) {
      const ctx = context('sign-enable-session')
      return workflowsFor(ctx).signEnableSession(ctx, details)
    },
    getOwners(chain) {
      const ctx = context('get-owners')
      return workflowsFor(ctx)
        .getOwners(ctx, toEvmChainReference(chain.id))
        .then((owners) =>
          owners
            ? { accounts: [...owners.accounts], threshold: owners.threshold }
            : null,
        )
    },
    getValidators(chain) {
      const ctx = context('get-validators')
      return workflowsFor(ctx)
        .getValidators(ctx, toEvmChainReference(chain.id))
        .then((addresses) => [...addresses])
    },
    getExecutors(chain) {
      const ctx = context('get-executors')
      return workflowsFor(ctx)
        .getExecutors(ctx, toEvmChainReference(chain.id))
        .then((addresses) => [...addresses])
    },
  }
  return account
}

/**
 * The orchestrator each environment serves managed Solana from. Any other
 * environment/endpoint pair has no matching Swig namespace behind it.
 */
const MANAGED_SOLANA_ENDPOINTS = {
  development: 'https://dev.v1.orchestrator.rhinestone.dev',
  production: 'https://v1.orchestrator.rhinestone.dev',
} as const satisfies Record<ResolvedSdkConfig['environment'], string>

export function isManagedSolanaEndpoint(
  environment: ResolvedSdkConfig['environment'],
  orchestratorUrl: string,
): boolean {
  return (
    Object.hasOwn(MANAGED_SOLANA_ENDPOINTS, environment) &&
    orchestratorUrl.replace(/\/+$/u, '') ===
      MANAGED_SOLANA_ENDPOINTS[environment]
  )
}

/** The explicitly selected Swig and optional local EVM composition. */
export interface SolanaSource {
  readonly owner: SolanaOwner
  readonly walletAddress: SolanaAddress
  readonly swigAddress: SolanaAddress
  /** The account's EVM address, managed or receiver. */
  readonly evmRecipient?: Address
  /** The managed EVM account's address in the other environment. */
  readonly evmAddressInOtherEnvironment?: Address
}

/**
 * The pairing whose state account (`by: 'swig'`) or wallet (`by: 'wallet'`)
 * is the configured `swig`, among the Swigs paired, under either environment's
 * namespace, with the account's EVM address, the managed account's address in
 * the other environment and an ECDSA owner's address; `undefined` when none
 * matches. Only an address both environments share, such as an EOA's, pairs
 * usefully under both namespaces.
 */
function findPairedSwig(source: SolanaSource, by: 'swig' | 'wallet') {
  const evmAddresses = [
    source.evmRecipient,
    source.evmAddressInOtherEnvironment,
    source.owner.type === 'ecdsa' ? source.owner.account.address : undefined,
  ]
  for (const evmAddress of evmAddresses) {
    if (!evmAddress) continue
    for (const [environment, namespace] of Object.entries(
      MANAGED_SWIG_NAMESPACES,
    )) {
      const paired = locateSwig(asSwigNamespace(namespace), evmAddress)
      if (paired[by] === source.swigAddress) {
        return { evmAddress, environment, swig: paired.swig }
      }
    }
  }
  return undefined
}

/**
 * The permanent root role a managed Solana owner installs on its Swig, from
 * the owner's own key and never from caller input. `refuse` throws when an
 * ECDSA owner carries no public key for its `address`, or a passkey's key is
 * not a point on P-256.
 */
export function solanaRootAuthority(
  owner: SolanaOwner,
  refuse: (message: string) => never,
): OrchestratorSwigInitData['authority'] {
  if (owner.type === 'passkey') {
    // Check x and y: compressing keeps only y's parity, which turns a key with
    // a wrong y into another valid point that the passkey cannot sign for.
    if (!compressedCurvePoint('secp256r1', owner.account.publicKey)) {
      return refuse("The passkey's public key is not a point on P-256.")
    }
    return {
      kind: 'secp256r1',
      publicKey: compressP256PublicKey(owner.account.publicKey),
    }
  }
  const publicKey = (owner.account as { publicKey?: unknown }).publicKey
  if (
    typeof publicKey !== 'string' ||
    !/^0x04[0-9a-fA-F]{128}$/u.test(publicKey)
  ) {
    return refuse(
      "Creating a Swig installs the ECDSA owner's public key as its root, and this owner account carries no uncompressed (`0x04…`) `publicKey`. Configure the Solana owner with a viem local account (such as `privateKeyToAccount`), which carries one.",
    )
  }
  if (
    !isAddressEqual(publicKeyToAddress(publicKey as Hex), owner.account.address)
  ) {
    return refuse(
      "The ECDSA owner's `publicKey` does not belong to its `address`.",
    )
  }
  return { kind: 'secp256k1', publicKey: publicKey as Hex }
}

function createSolanaOrigin(source: SolanaSource) {
  // A wallet's wallet belongs to no Swig: funds sent to it are lost.
  const pairedWallet = findPairedSwig(source, 'wallet')
  if (pairedWallet) {
    throw new InvalidAccountConfigError(
      `\`solana.swig\` is the wallet of the Swig paired with ${pairedWallet.evmAddress} in ${pairedWallet.environment}: configure its state account, ${pairedWallet.swig}, instead.`,
    )
  }
  return { walletAddress: source.walletAddress }
}

/**
 * The restricted facade of a managed Solana account without managed EVM
 * capabilities. An optional EVM receiver is used only for address access.
 */
export function createSolanaAccountFacade<C extends RhinestoneAccountConfig>(
  source: SolanaSource,
  publicConfig: Readonly<C>,
): SolanaStandaloneAccount<C> {
  createSolanaOrigin(source)
  return {
    config: publicConfig as Readonly<CapturedConfig<C>>,
    getAddress: ((vm: AccountVm) => {
      if (vm === 'solana') return source.walletAddress
      if (vm === 'evm' && source.evmRecipient) return source.evmRecipient
      throw new AccountVmNotConfiguredError(String(vm))
    }) as RhinestoneAccountBase<C>['getAddress'],
  }
}

function userOperationSignerSelection(
  context: AccountInvocationContext<Compat>,
  transaction: UserOperationTransaction,
): OwnerSignerSelection | undefined {
  if (!transaction.signers) return undefined
  if (transaction.signers?.type === 'session') {
    throw new Error('No account found')
  }
  const selection = adaptUserOperationSignerSelection(
    context.account,
    transaction.signers,
  )
  if (selection.kind !== 'owner') throw new Error('No account found')
  return selection
}

function adaptCall(call: CallInput, chainId: number | undefined) {
  if ('resolve' in call) {
    return {
      resolve: async (ctx: {
        config: unknown
        chain: { id: number }
        account: Address
      }) => {
        const chain = getChainById(ctx.chain.id)
        const value = await call.resolve({
          config: ctx.config as never,
          chain,
          accountAddress: ctx.account,
        })
        return (Array.isArray(value) ? value : [value]).map((item) =>
          normalizeCall(item, ctx.chain.id),
        )
      },
    }
  }
  if (chainId === undefined) {
    throw new Error('Destination calls are not supported for non-EVM chains')
  }
  return normalizeCall(call, chainId)
}
