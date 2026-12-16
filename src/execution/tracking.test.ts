import { zeroAddress, zeroHash } from 'viem'
import { expect, test, vi } from 'vitest'
import { fakeTracking } from '../../test/fakes/execution-tracking'
import { toEvmChainReference } from '../chains/caip2'
import { trackExecution } from './tracking'

const submitted = {
  account: zeroAddress,
  chain: toEvmChainReference(84532),
  intentId: 42n,
  fromBlock: 17n,
}
const expiring = { ...submitted, expires: 100n }

test('expiry requires a complete scan through the latest head, including the last partial range', async () => {
  const { context, heads, logRanges } = fakeTracking()
  heads.finalized = { number: 1500n, timestamp: 101n }
  heads.latest = { number: 2017n, timestamp: 102n }
  await expect(trackExecution(context, expiring, 500)).resolves.toEqual({
    status: 'expired',
    expires: 100n,
  })
  expect(logRanges()).toEqual([
    [17n, 1016n],
    [1017n, 2016n],
    [2017n, 2017n],
  ])
})

test('polls only new blocks until finality, then finds a fill moved earlier by a reorg', async () => {
  const { context, heads, findExecution, logRanges } = fakeTracking()
  heads.latest = { number: 20n, timestamp: 100n }
  findExecution
    .mockImplementationOnce(async () => {
      heads.latest = { number: 21n, timestamp: 101n }
      return undefined
    })
    .mockImplementationOnce(async () => {
      heads.finalized = heads.latest
      return undefined
    })
    .mockImplementation(async ({ fromBlock }) =>
      fromBlock <= 19n ? zeroHash : undefined,
    )
  await expect(trackExecution(context, expiring, 3_000)).resolves.toEqual({
    status: 'executed',
    transactionHash: zeroHash,
  })
  expect(logRanges()).toEqual([
    [17n, 20n],
    [21n, 21n],
    [17n, 21n],
  ])
})

test.each([
  ['only the latest head is past expiry', 20n, 99n],
  ['the finalized timestamp equals expiry', 20n, 100n],
  ['the latest head lags behind finality', 30n, 101n],
] as const)('does not declare expiry when %s', async (_, number, timestamp) => {
  const { context, heads, sleep } = fakeTracking()
  heads.latest = { number: 25n, timestamp: 105n }
  heads.finalized = { number, timestamp }
  await expect(trackExecution(context, expiring, 1_250)).resolves.toEqual({
    status: 'timeout',
  })
  expect(sleep.mock.calls).toEqual([[1_000], [250]])
})

test('an execution without expiry times out without querying finality', async () => {
  const { context, getHead, sleep } = fakeTracking()
  await expect(trackExecution(context, submitted, 0)).resolves.toEqual({
    status: 'timeout',
  })
  expect(getHead).toHaveBeenCalledExactlyOnceWith('latest')
  expect(sleep).not.toHaveBeenCalled()
})

test('an infinite wait does not schedule a timer', async () => {
  const { context, findExecution } = fakeTracking()
  const timeout = vi.spyOn(context.clock, 'timeout')
  findExecution.mockResolvedValue(zeroHash)
  await expect(trackExecution(context, submitted, Infinity)).resolves.toEqual({
    status: 'executed',
    transactionHash: zeroHash,
  })
  expect(timeout).not.toHaveBeenCalled()
})

test('a failed page cannot establish expiry', async () => {
  const { context, heads, findExecution } = fakeTracking()
  heads.finalized = { number: 1100n, timestamp: 101n }
  heads.latest = heads.finalized
  const failure = new Error('logs unavailable')
  findExecution.mockResolvedValueOnce(undefined).mockRejectedValueOnce(failure)
  await expect(trackExecution(context, expiring, 500)).rejects.toBe(failure)
})
