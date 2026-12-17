import type { Address, Hash } from 'viem'
import type { EvmChainReference } from '../chains/types'
import type { IntentExecutionPort } from '../clients/rpc/port'
import {
  ExecutionExpiredError,
  WaitForExecutionTimeoutError,
} from '../errors/execution'

const BLOCK_RANGE = 1_000n
const POLL_INTERVAL_MS = 1_000
const WAIT_TIMEOUT_MS = 180_000
const MAX_TIMER_MS = 2_147_483_647

export interface ClockPort {
  readonly now: () => number
  readonly sleep: (milliseconds: number) => Promise<void>
  readonly timeout: <T>(
    promise: Promise<T>,
    milliseconds: number,
    error: () => Error,
  ) => Promise<T>
}

export interface ExecutionTrackingContext {
  readonly executor: Address
  readonly rpc: IntentExecutionPort
  readonly clock: ClockPort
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

export async function waitForIntentExecution(
  context: ExecutionTrackingContext,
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

export async function trackExecution(
  context: ExecutionTrackingContext,
  execution: SubmittedIntentExecution,
  timeout: number,
): Promise<ExecutionOutcome> {
  return boundPolling(
    context.clock,
    pollExecution(context, execution, timeout),
    timeout,
  )
}

export async function boundPolling<T>(
  clock: ClockPort,
  polling: Promise<T>,
  timeout: number,
): Promise<T | { readonly status: 'timeout' }> {
  const limit = timeout > 0 ? timeout : 0
  if (limit > MAX_TIMER_MS) return polling
  const timedOut = new Error()
  try {
    return await clock.timeout(polling, limit, () => timedOut)
  } catch (error) {
    if (error === timedOut) return { status: 'timeout' }
    throw error
  }
}

async function pollExecution(
  { executor, rpc, clock }: ExecutionTrackingContext,
  execution: SubmittedIntentExecution,
  timeout: number,
): Promise<ExecutionOutcome> {
  const { account, chain, intentId, expires } = execution
  const reader = rpc.forChain(chain)
  const deadline = clock.now() + timeout
  let fromBlock = execution.fromBlock
  for (;;) {
    const finalized =
      expires === undefined ? undefined : await reader.getHead('finalized')
    const head = await reader.getHead('latest')
    const expiryIsFinal =
      expires !== undefined &&
      finalized !== undefined &&
      finalized.timestamp > expires &&
      head.number >= finalized.number
    if (expiryIsFinal) fromBlock = execution.fromBlock
    while (fromBlock <= head.number) {
      const last = fromBlock + BLOCK_RANGE - 1n
      const toBlock = last < head.number ? last : head.number
      const transactionHash = await reader.findExecution({
        executor,
        account,
        nonce: intentId,
        fromBlock,
        toBlock,
      })
      if (transactionHash) return { status: 'executed', transactionHash }
      fromBlock = toBlock + 1n
    }
    if (expiryIsFinal) return { status: 'expired', expires }
    const remaining = deadline - clock.now()
    if (!(remaining > 0)) return { status: 'timeout' }
    await clock.sleep(Math.min(POLL_INTERVAL_MS, remaining))
  }
}
