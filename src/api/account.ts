import type {
  Address,
  Chain,
  HashTypedDataParameters,
  Hex,
  SignableMessage,
  TypedData,
  TypedDataDefinition,
} from 'viem'
import { resolveCalls } from '../calls/resolve'
import { toEvmChainReference } from '../chains/caip2'
import type { SolanaAddress } from '../chains/non-evm'
import { normalizeTokenAddress } from '../chains/tokens'
import type {
  CalldataInput,
  CallInput,
  EvmAccountConfig,
  RhinestoneAccountConfig,
  Session,
  SignerSet,
  SolanaManagedAccountConfig,
  SolanaStandaloneAccountConfig,
} from '../config/account'
import type { LegacyAccountConfig } from '../config/legacy'
import { materializeAccountInvocationContext } from '../config/resolve'
import type { AccountInvocationContext } from '../config/resolved'
import { AccountVmNotConfiguredError } from '../errors/capability'
import { createAccountExecution } from '../execution/account'
import { assertNoCallValue } from '../execution/operation'
import type {
  PreparedSolanaExecution,
  SignedSolanaExecution,
  SolanaExecutionInput,
  SolanaExecutionReceipt,
  SubmittedSolanaExecution,
} from '../execution/solana-types'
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
import type { CoreComposition } from './compose-types'
import { adaptSignerSelection } from './signer-selection'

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

/** Sponsored execution of Solana instructions through the account's Swig. */
export interface ManagedSolanaAccount {
  /**
   * Prepare Solana instructions for the account's Swig to run.
   *
   * Reads the Swig and finds the role its configured owner signs for, so the
   * Swig must already exist. The instructions run in order with the Swig
   * wallet as their only signer. The relayer pays the fee and sets the
   * compute budget.
   * @param input The Solana cluster and the instructions to run.
   * @returns The handle to pass to `signExecution`.
   * @throws SolanaInstructionNotSupportedError when an instruction needs another signer or sets the compute budget
   * @throws UnsupportedAccountCapabilityError when the cluster is not supported, or the Swig does not exist, uses the legacy layout or has no role for the owner
   * @example
   * ```ts
   * import { solanaDevnet } from '@rhinestone/sdk/solana'
   *
   * const prepared = await account.prepareExecution({
   *   chain: solanaDevnet,
   *   instructions: [instruction],
   * })
   * ```
   * @see {@link signExecution}
   */
  prepareExecution(
    input: SolanaExecutionInput,
  ): Promise<PreparedSolanaExecution>
  /**
   * Sign a prepared Solana execution with the Swig's owner.
   *
   * The signature commits to the current slot and the role's next counter. It
   * expires 60 slots later, about 24 seconds, so submit it right away.
   * `expires` counts only the time left once the owner has signed.
   * @param prepared The original handle from this account's `prepareExecution`.
   * @returns The signed instructions and the intent ID to submit them under.
   * @throws ExecutionExpiredError when the owner took longer than the 60 slots to sign; prepare and sign again
   * @throws UnsupportedAccountCapabilityError when `prepared` is not an original handle of this account instance, or a passkey assertion exceeds what the Swig program accepts
   * @example
   * ```ts
   * const signed = await account.signExecution(prepared)
   * ```
   * @see {@link submitExecution}
   */
  signExecution(
    prepared: PreparedSolanaExecution,
  ): Promise<SignedSolanaExecution>
  /**
   * Submit a signed Solana execution for sponsored relay.
   *
   * Sends the signed instructions to the Rhinestone orchestrator, which relays
   * them on the execution's cluster. Submission never signs. It is available
   * only in the development environment (`useDevContracts: true`) for now.
   *
   * Only `IntentRejectedError` proves the execution was not stored. After any
   * other failure it can still run until it expires.
   * @param signed The unchanged result of this account's `signExecution`.
   * @returns The submitted execution to pass to `waitForExecution`.
   * @throws IntentRejectedError when the orchestrator refuses the execution; nothing was stored
   * @throws UnsupportedAccountCapabilityError when `signed` is not an unchanged `signExecution` result of this account instance, or the SDK runs in production
   * @example
   * ```ts
   * const submitted = await account.submitExecution(signed)
   * ```
   * @see {@link waitForExecution}
   */
  submitExecution(
    signed: SignedSolanaExecution,
  ): Promise<SubmittedSolanaExecution>
  /**
   * Wait for a submitted Solana execution to land.
   *
   * Searches the Swig's transactions through the cluster's public RPC for the
   * signed instructions. Expiry is reported only after a finalized slot passes
   * the signature's last valid slot and a finalized search of that window
   * found no run, so it is final and safe to re-sign.
   * @param submitted The handle returned by this account's `submitExecution`.
   * @param options `timeout` in milliseconds, three minutes by default.
   * @returns The signature and slot of the transaction that ran the execution.
   * @throws ExecutionExpiredError when the signature expired without the execution running
   * @throws WaitForExecutionTimeoutError when `timeout` elapsed first
   * @example
   * ```ts
   * const { signature } = await account.waitForExecution(submitted)
   * ```
   */
  waitForExecution(
    submitted: SubmittedSolanaExecution,
    options?: WaitForExecutionOptions,
  ): Promise<SolanaExecutionReceipt>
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
> extends RhinestoneAccountBase<C>,
    ManagedSolanaAccount {}

/** Full EVM management, signing, execution and account-read capabilities. */
export interface ManagedEvmAccount<
  C extends RhinestoneAccountConfig = DefaultAccountConfig,
> {
  /** The captured composite account configuration. */
  config: Readonly<CapturedConfig<C>>
  /**
   * Prepare sponsored same-chain calls for local signing without requesting a quote.
   *
   * Install IntentExecutor on the deployed or delegated Nexus account first.
   * Mix direct calls with action builders. Preparation resolves each action
   * once, in order, and requires at least one resulting call.
   * @param input Ordered calls with zero native value and an optional sudo session grant.
   * @returns The operation digest, nonce and signed expiry, when supported.
   * @example
   * ```ts
   * import * as passkeys from '@rhinestone/sdk/actions/passkeys'
   *
   * const prepared = await account.prepareExecution({
   *   chain: base,
   *   calls: [{ to: token, data }, passkeys.enable(credential)],
   * })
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
   * @throws IntentSubmissionFailedError when the execution was stored but its relay was not confirmed; it can still run until it expires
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
    : Readonly<Record<never, never>>) &
  (HasManagedSolana<C> extends true
    ? ManagedSolanaAccount
    : Readonly<Record<never, never>>)

export function getEvmAddress(
  composition: CoreComposition<LegacyAccountConfig<unknown>>,
  config: LegacyAccountConfig<unknown>,
): Address {
  const ctx = materializeAccountInvocationContext(
    composition.config,
    config,
    'get-address',
  )
  return composition
    .createAccount(ctx)
    .workflows.getAddress(ctx, toEvmChainReference(1))
}

export function createAccountFacade<C extends RhinestoneAccountConfig>(
  compatibilityConfig: LegacyAccountConfig<unknown>,
  publicConfig: Readonly<C>,
  composition: CoreComposition<LegacyAccountConfig<unknown>>,
  solanaAddress?: SolanaAddress,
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
      const ctx = context('prepare-execution')
      return workflowsFor(ctx).prepareExecution(ctx, input)
    },
    sign: (prepared) => {
      const ctx = context('sign-execution')
      return workflowsFor(ctx).signExecution(ctx, prepared)
    },
    submit: (signed, replace) => {
      const ctx = context('submit-execution')
      return workflowsFor(ctx).submitExecution(ctx, signed, replace)
    },
    wait: (submitted, timeout) => {
      const ctx = context('wait-for-execution')
      return workflowsFor(ctx).waitForExecution(ctx, submitted, timeout)
    },
  })
  const account: ManagedEvmAccount<C> = {
    config: publicConfig as Readonly<CapturedConfig<C>>,
    async prepareExecution({ calls, ...input }) {
      return execution.prepareExecution({
        ...input,
        calls: await resolveCalls(
          calls.map((call) => adaptCall(call, input.chain)),
          {
            account: getEvmAddress(composition, compatibilityConfig),
            chain: toEvmChainReference(input.chain.id),
            config: compatibilityConfig,
          },
          (call, callIndex) =>
            assertNoCallValue(call, callIndex, input.chain.id),
        ),
      })
    },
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
          ? { signers: adaptSignerSelection(ctx.account, signers, chain.id) }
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
          ? { signers: adaptSignerSelection(ctx.account, signers, chain.id) }
          : {}),
      })
      return result.signature
    },
    waitForExecution: execution.waitForExecution,
    getAddress: ((vm: AccountVm): Address | SolanaAddress => {
      if (vm === 'solana' && solanaAddress) return solanaAddress
      if (vm === 'evm') return getEvmAddress(composition, compatibilityConfig)
      throw new AccountVmNotConfiguredError(String(vm))
    }) as ManagedEvmAccount<C>['getAddress'],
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

function adaptCall(call: CallInput, chain: Chain) {
  if ('resolve' in call) {
    return {
      resolve: async (ctx: { config: unknown; account: Address }) => {
        const value = await call.resolve({
          config: ctx.config as never,
          chain,
          accountAddress: ctx.account,
        })
        return (Array.isArray(value) ? value : [value]).map((item) =>
          normalizeCall(item, chain.id),
        )
      },
    }
  }
  return normalizeCall(call, chain.id)
}

function normalizeCall(call: CalldataInput, chainId: number) {
  return {
    target: normalizeTokenAddress(call.to, chainId, false) as Address,
    value: call.value ?? 0n,
    data: call.data ?? '0x',
  }
}
