import type { Address, Hash } from 'viem'
import { IntentSubmissionFailedError } from '../../clients/orchestrator-v2/errors'
import type { OrchestratorV2Port } from '../../clients/orchestrator-v2/port'
import type {
  OrchestratorV2EvmCall,
  OrchestratorV2EvmLeg,
} from '../../clients/orchestrator-v2/types'
import type { IntentExecutionPort } from '../../clients/rpc/port'

interface ExecutionClock {
  readonly now: () => number
  readonly sleep: (milliseconds: number) => Promise<void>
}

export interface SignedExecution {
  readonly account: Address
  readonly intentId: bigint
  readonly call: OrchestratorV2EvmCall
  readonly expires?: bigint
}

export interface SubmittedExecution {
  readonly executor: Address
  readonly account: Address
  readonly intentId: bigint
  readonly fromBlock: bigint
  readonly expires?: bigint
}

type ExecutionOutcome =
  | { readonly status: 'executed'; readonly transactionHash: Hash }
  | { readonly status: 'expired' }
  | { readonly status: 'timeout' }

const blockRange = 1_000n

function isSubmissionTimeout(error: unknown): boolean {
  if (!(error instanceof Error) || error.name === 'AbortError') return false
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

export async function submitExecution(
  context: {
    readonly rpc: IntentExecutionPort
    readonly client: OrchestratorV2Port
    readonly chainId: OrchestratorV2EvmLeg['chainId']
    readonly clock: ExecutionClock
    readonly timeoutMs: number
  },
  signed: SignedExecution,
  replace?: () => Promise<SignedExecution>,
): Promise<
  SubmittedExecution & {
    readonly traceId: string
    readonly transactionHash?: Hash
  }
> {
  const { rpc, client, chainId, clock, timeoutMs } = context
  const { account, intentId, call, expires } = signed
  const { number: fromBlock } = await rpc.getHead('latest')
  const execution = {
    account,
    intentId,
    executor: call.to,
    fromBlock,
    ...(expires === undefined ? {} : { expires }),
  }
  try {
    const { traceId } = await client.submitIntent({
      intentId,
      leg: { type: 'evm', chainId, calls: [call] },
    })
    return { ...execution, traceId }
  } catch (error) {
    if (!replace || expires === undefined) throw error
    if (
      !(error instanceof IntentSubmissionFailedError) &&
      !isSubmissionTimeout(error)
    ) {
      throw error
    }
    const outcome = await waitForIntentExecution(
      rpc,
      execution,
      clock,
      timeoutMs,
      'finalized',
    )
    if (outcome.status === 'executed') {
      const traceId =
        error instanceof IntentSubmissionFailedError ? error.traceId : ''
      return { ...execution, traceId, transactionHash: outcome.transactionHash }
    }
    if (outcome.status !== 'expired') throw error
    const replacement = await replace()
    if (
      replacement.intentId === intentId ||
      replacement.account !== account ||
      replacement.call.to !== call.to
    ) {
      throw error
    }
    return submitExecution(context, replacement)
  }
}

export async function waitForIntentExecution(
  rpc: IntentExecutionPort,
  execution: SubmittedExecution,
  clock: ExecutionClock,
  timeoutMs: number,
  blockTag: 'latest' | 'finalized' = 'latest',
): Promise<ExecutionOutcome> {
  const deadline = clock.now() + timeoutMs
  const { executor, account, intentId, expires } = execution
  let fromBlock = execution.fromBlock
  for (;;) {
    const head = await rpc.getHead(blockTag)
    const expired = expires !== undefined && head.timestamp > expires
    if (expired) fromBlock = execution.fromBlock
    while (fromBlock <= head.number) {
      const last = fromBlock + blockRange - 1n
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
    if (expired && head.number >= execution.fromBlock)
      return { status: 'expired' }
    const remaining = deadline - clock.now()
    if (remaining <= 0) return { status: 'timeout' }
    await clock.sleep(Math.min(1_000, remaining))
  }
}
