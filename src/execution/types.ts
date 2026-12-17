import type { Address, Chain, Hash, Hex } from 'viem'
import type { CallInput, ChainSessionConfig } from '../config/account'
import type { PreparedIntentExecutorOperation } from './operation'
import type { SubmittedIntentExecution } from './tracking'

export type { CalldataInput, CallResolveContext } from '../config/account'

/** Sponsored direct calls and action builder results on one EVM chain. Omit `grant` to use the configured owners. */
export interface ExecutionInput {
  readonly chain: Chain
  /** Actions resolve once in order during preparation. The batch must yield at least one call. */
  readonly calls: readonly [CallInput, ...CallInput[]]
  /** Unix seconds. Defaults to two minutes from preparation where signed expiry is supported. */
  readonly expires?: number
  readonly grant?: ChainSessionConfig
}

/** A signing handle bound to the account instance that prepared it. */
class PreparedExecution {
  private declare readonly executionHandle: never
  readonly account: Address
  readonly chainId: number
  readonly intentId: bigint
  declare readonly expires?: bigint
  readonly digest: Hash

  constructor({ operation, digest }: PreparedIntentExecutorOperation) {
    this.account = operation.account
    this.chainId = operation.chainId
    this.intentId = operation.nonce
    this.digest = digest
    if (operation.expires !== undefined) this.expires = operation.expires
    Object.freeze(this)
  }
}

export { PreparedExecution }

/** An encoded IntentExecutor call ready for relay on `chainId`. */
export interface SignedExecution extends Readonly<PreparedExecution> {
  readonly call: { readonly to: Address; readonly data: Hex }
}

/** Options for `submitExecution`. */
export interface SubmitExecutionOptions {
  /**
   * Prepare and sign a replacement execution. The SDK calls it at most once,
   * only after the submission failed or timed out and a finalized block is
   * past the signed expiry with no execution found.
   */
  readonly replace?: () => Promise<SignedExecution>
}

/** A submitted execution, bound to the account instance that submitted it. */
class SubmittedExecution {
  private declare readonly submissionHandle: never
  readonly account: Address
  readonly chainId: number
  /** The intent ID, which is also the execution's onchain nonce. */
  readonly intentId: bigint
  /** Unix seconds after which the execution can no longer run. */
  declare readonly expires?: bigint

  constructor({ account, chain, intentId, expires }: SubmittedIntentExecution) {
    this.account = account
    this.chainId = chain.id
    this.intentId = intentId
    if (expires !== undefined) this.expires = expires
    Object.freeze(this)
  }
}

export { SubmittedExecution }

/** Options for waiting on a submitted execution. */
export interface WaitForExecutionOptions {
  /**
   * Longest time to wait, in milliseconds, before throwing
   * `WaitForExecutionTimeoutError`. Defaults to three minutes, which is
   * usually shorter than an L2's finality lag.
   */
  readonly timeout?: number
}

/** The transaction that ran a submitted execution. */
export interface ExecutionReceipt {
  readonly transactionHash: Hash
}
