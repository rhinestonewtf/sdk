import type { Address, Hash } from 'viem'
import type { IntentExecutionPort } from '../../clients/rpc/port'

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

export async function waitForIntentExecution(
  rpc: IntentExecutionPort,
  execution: SubmittedExecution,
  clock: {
    readonly now: () => number
    readonly sleep: (milliseconds: number) => Promise<void>
  },
  timeoutMs: number,
): Promise<ExecutionOutcome> {
  const deadline = clock.now() + timeoutMs
  const { executor, account, intentId, expires } = execution
  let fromBlock = execution.fromBlock
  for (;;) {
    const head = await rpc.getHead()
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
