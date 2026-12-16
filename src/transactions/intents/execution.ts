import { type Address, type Hash, isAddressEqual } from 'viem'
import { toEvmChainReference } from '../../chains/caip2'
import type { EvmChainReference } from '../../chains/types'
import { IntentSubmissionFailedError } from '../../clients/orchestrator-v2/errors'
import type { OrchestratorV2Port } from '../../clients/orchestrator-v2/port'
import type {
  IntentExecutionPort,
  IntentExecutionReadPort,
} from '../../clients/rpc/port'
import { UnsupportedAccountCapabilityError } from '../../errors/capability'
import {
  ExecutionExpiredError,
  WaitForExecutionTimeoutError,
} from '../../errors/execution'
import { decodeIntentExecutorCall } from '../../modules/intent-executor'
import type { IntentExecutorLegCall } from './executor-operation'

export interface IntentExecutionContext {
  readonly accountAddress: (chain: EvmChainReference) => Address
  readonly executor: Address
  readonly rpc: IntentExecutionPort
  readonly client?: OrchestratorV2Port
  readonly clock: {
    readonly now: () => number
    readonly sleep: (milliseconds: number) => Promise<void>
    readonly timeout: <T>(
      promise: Promise<T>,
      milliseconds: number,
      error: () => Error,
    ) => Promise<T>
  }
}

export interface SignedIntentExecution {
  readonly chainId: number
  readonly call: IntentExecutorLegCall
}

export interface SubmittedIntentExecution {
  readonly account: Address
  readonly chain: EvmChainReference
  readonly intentId: bigint
  readonly expires?: bigint
  readonly fromBlock: bigint
}

type ExecutionOutcome =
  | { readonly status: 'executed'; readonly transactionHash: Hash }
  | { readonly status: 'expired'; readonly expires: bigint }
  | { readonly status: 'timeout' }

const BLOCK_RANGE = 1_000n
const POLL_INTERVAL_MS = 1_000
const WAIT_TIMEOUT_MS = 180_000
const REPLACEMENT_TIMEOUT_MS = 3_600_000
const MAX_TIMER_MS = 2_147_483_647

export async function submitIntentExecution(
  context: IntentExecutionContext,
  signed: SignedIntentExecution,
  replace?: () => Promise<SignedIntentExecution>,
): Promise<SubmittedIntentExecution> {
  const { client } = context
  if (!client) {
    throw new UnsupportedAccountCapabilityError(
      'Submitting executions is not available in production yet. Relay the signed `call` yourself, or create the SDK with `useDevContracts: true`.',
    )
  }
  const { call, ...execution } = submittableExecution(context, signed)
  const rpc = context.rpc.forChain(execution.chain)
  const { number: fromBlock } = await rpc.getHead('latest')
  const submitted = { ...execution, fromBlock }
  try {
    await client.submitIntent({
      intentId: submitted.intentId,
      leg: { type: 'evm', chainId: submitted.chain.caip2, calls: [call] },
    })
    return submitted
  } catch (error) {
    if (!replace || submitted.expires === undefined || !isAmbiguous(error)) {
      throw error
    }
    const outcome = await trackExecution(
      context,
      submitted,
      REPLACEMENT_TIMEOUT_MS,
    )
    if (outcome.status === 'executed') return submitted
    if (outcome.status === 'timeout') throw error
    const replacement = await replace()
    const { chain, intentId } = submitted
    if (
      replacement.chainId !== chain.id ||
      submittableExecution(context, replacement).intentId === intentId
    ) {
      throw new UnsupportedAccountCapabilityError(
        `\`replace\` must prepare and sign a new execution on chain ${chain.id}.`,
        { chainId: chain.id },
      )
    }
    return submitIntentExecution(context, replacement)
  }
}

export async function waitForIntentExecution(
  context: Pick<IntentExecutionContext, 'executor' | 'rpc' | 'clock'>,
  submitted: SubmittedIntentExecution,
  timeout = WAIT_TIMEOUT_MS,
): Promise<{ readonly transactionHash: Hash }> {
  const outcome = await trackExecution(context, submitted, timeout)
  const { chain, intentId } = submitted
  switch (outcome.status) {
    case 'executed':
      return { transactionHash: outcome.transactionHash }
    case 'expired':
      throw new ExecutionExpiredError({
        chainId: chain.id,
        intentId,
        expires: outcome.expires,
      })
    case 'timeout':
      throw new WaitForExecutionTimeoutError({
        chainId: chain.id,
        intentId,
        timeout,
      })
  }
}

function submittableExecution(
  context: Pick<IntentExecutionContext, 'accountAddress' | 'executor'>,
  signed: SignedIntentExecution,
): Omit<SubmittedIntentExecution, 'fromBlock'> & {
  readonly call: IntentExecutorLegCall
} {
  const chain = toEvmChainReference(signed.chainId)
  const account = context.accountAddress(chain)
  const { to, data } = signed.call
  const operation = decodeIntentExecutorCall(data)
  if (
    !operation ||
    !isAddressEqual(operation.account, account) ||
    !isAddressEqual(to, context.executor)
  ) {
    throw new UnsupportedAccountCapabilityError(
      `Submit an unchanged \`signExecution\` result of this account (${account}) from the same SDK environment.`,
      { chainId: chain.id },
    )
  }
  return {
    account,
    chain,
    intentId: operation.nonce,
    call: { to, data },
    ...(operation.expires === undefined ? {} : { expires: operation.expires }),
  }
}

function isAmbiguous(error: unknown): boolean {
  if (error instanceof IntentSubmissionFailedError) return true
  if (!(error instanceof Error)) return false
  if (error.name === 'TimeoutError') return true
  const cause = error.cause ?? error
  return (
    typeof cause === 'object' &&
    'code' in cause &&
    [
      'ETIMEDOUT',
      'UND_ERR_CONNECT_TIMEOUT',
      'UND_ERR_HEADERS_TIMEOUT',
      'UND_ERR_BODY_TIMEOUT',
    ].includes(String(cause.code))
  )
}

async function finalizedExpiry(
  rpc: IntentExecutionReadPort,
  expires: bigint | undefined,
): Promise<{ readonly expires: bigint; readonly block: bigint } | undefined> {
  if (expires === undefined) return undefined
  const finalized = await rpc.getHead('finalized')
  return finalized.timestamp > expires
    ? { expires, block: finalized.number }
    : undefined
}

async function trackExecution(
  context: Pick<IntentExecutionContext, 'executor' | 'rpc' | 'clock'>,
  execution: SubmittedIntentExecution,
  timeout: number,
): Promise<ExecutionOutcome> {
  const polling = pollExecution(context, execution, timeout)
  const limit = timeout > 0 ? timeout : 0
  if (limit > MAX_TIMER_MS) return polling
  const timedOut = new Error()
  return context.clock
    .timeout(polling, limit, () => timedOut)
    .catch((error: unknown) => {
      if (error === timedOut) return { status: 'timeout' } as const
      throw error
    })
}

async function pollExecution(
  context: Pick<IntentExecutionContext, 'executor' | 'rpc' | 'clock'>,
  execution: SubmittedIntentExecution,
  timeout: number,
): Promise<ExecutionOutcome> {
  const { executor, clock } = context
  const rpc = context.rpc.forChain(execution.chain)
  const deadline = clock.now() + timeout
  const { account, intentId } = execution
  let fromBlock = execution.fromBlock
  for (;;) {
    const final = await finalizedExpiry(rpc, execution.expires)
    const head = await rpc.getHead('latest')
    const expired = final && head.number >= final.block ? final : undefined
    if (expired) fromBlock = execution.fromBlock
    while (fromBlock <= head.number) {
      const last = fromBlock + BLOCK_RANGE - 1n
      const toBlock = last < head.number ? last : head.number
      const transactionHash = await rpc.findExecution({
        executor,
        account,
        nonce: intentId,
        fromBlock,
        toBlock,
      })
      if (transactionHash) return { status: 'executed', transactionHash }
      fromBlock = toBlock + 1n
    }
    if (expired) return { status: 'expired', expires: expired.expires }
    const remaining = deadline - clock.now()
    if (!(remaining > 0)) return { status: 'timeout' }
    await clock.sleep(Math.min(POLL_INTERVAL_MS, remaining))
  }
}
