import { zeroAddress } from 'viem'
import { vi } from 'vitest'
import type { IntentExecutionReadPort } from '../../src/clients/rpc/port'
import type {
  ClockPort,
  ExecutionTrackingContext,
} from '../../src/execution/tracking'

export function fakeTracking(
  timeout: ClockPort['timeout'] = (promise) => promise,
) {
  const heads = {
    latest: { number: 17n, timestamp: 100n },
    finalized: { number: 15n, timestamp: 90n },
  }
  const getHead = vi.fn<IntentExecutionReadPort['getHead']>(
    async (tag) => heads[tag],
  )
  const findExecution = vi
    .fn<IntentExecutionReadPort['findExecution']>()
    .mockResolvedValue(undefined)
  const logRanges = () =>
    findExecution.mock.calls.map(([{ fromBlock, toBlock }]) => [
      fromBlock,
      toBlock,
    ])
  let now = 0
  const sleep = vi.fn(async (milliseconds: number) => {
    now += milliseconds
  })
  const context: ExecutionTrackingContext = {
    executor: zeroAddress,
    rpc: { forChain: () => ({ getHead, findExecution }) },
    clock: { now: () => now, sleep, timeout },
  }
  return { context, heads, getHead, findExecution, logRanges, sleep }
}
