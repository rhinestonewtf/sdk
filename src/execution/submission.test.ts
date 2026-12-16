import { zeroAddress } from 'viem'
import { expect, test, vi } from 'vitest'
import { fakeTracking } from '../../test/fakes/execution-tracking'
import { IntentSubmissionFailedError } from '../clients/orchestrator-v2/errors'
import type { OrchestratorV2Port } from '../clients/orchestrator-v2/port'
import { submitIntentExecution } from './submission'

const signed = {
  account: zeroAddress,
  chainId: 84532,
  intentId: 42n,
  call: { to: zeroAddress, data: '0x1234' },
} as const
const expiring = { ...signed, expires: 100n }
const replacement = { ...signed, intentId: 43n, expires: 200n }
const ambiguous = [
  new IntentSubmissionFailedError({ message: 'stored' }),
  new DOMException('deadline', 'TimeoutError'),
  new TypeError('fetch failed', { cause: { code: 'UND_ERR_HEADERS_TIMEOUT' } }),
]

test.each(ambiguous)(
  'after %s replaces only once the final scan is empty',
  async (error) => {
    const { context, heads, findExecution, logRanges } = fakeTracking()
    const submitIntent = vi
      .fn<OrchestratorV2Port['submitIntent']>()
      .mockRejectedValueOnce(error)
      .mockResolvedValue({ intentId: replacement.intentId, traceId: 'trace' })
    heads.latest = { number: 18n, timestamp: 101n }
    findExecution.mockImplementationOnce(async () => {
      heads.finalized = heads.latest
      heads.latest = { number: 21n, timestamp: 102n }
      return undefined
    })
    const replace = vi.fn(async () => {
      expect(logRanges()).toEqual([
        [18n, 18n],
        [18n, 21n],
      ])
      return replacement
    })
    const result = await submitIntentExecution(
      { submitIntent },
      context,
      expiring,
      replace,
    )
    expect(replace).toHaveBeenCalledOnce()
    expect(submitIntent.mock.calls.map(([intent]) => intent.intentId)).toEqual([
      42n,
      43n,
    ])
    expect(result).toMatchObject({ intentId: 43n, fromBlock: 21n })
  },
)

test.each(ambiguous)(
  'surfaces %s without tracking when replacement is impossible',
  async (error) => {
    const { context, getHead, findExecution } = fakeTracking()
    const client = { submitIntent: vi.fn().mockRejectedValue(error) }
    const replace = vi.fn(async () => replacement)
    await expect(
      submitIntentExecution(client, context, signed, replace),
    ).rejects.toBe(error)
    await expect(submitIntentExecution(client, context, expiring)).rejects.toBe(
      error,
    )
    expect(replace).not.toHaveBeenCalled()
    expect(getHead.mock.calls).toEqual([['latest'], ['latest']])
    expect(findExecution).not.toHaveBeenCalled()
  },
)

test('a tracking deadline preserves the original submission error without re-signing', async () => {
  const { context, getHead } = fakeTracking(
    async (_, milliseconds, timeout) => {
      expect(milliseconds).toBe(3_600_000)
      throw timeout()
    },
  )
  const error = new IntentSubmissionFailedError({ message: 'stored' })
  const client = { submitIntent: vi.fn().mockRejectedValue(error) }
  const replace = vi.fn(async () => replacement)
  getHead
    .mockResolvedValueOnce({ number: 17n, timestamp: 99n })
    .mockImplementationOnce(() => new Promise(() => {}))
  await expect(
    submitIntentExecution(client, context, expiring, replace),
  ).rejects.toBe(error)
  expect(replace).not.toHaveBeenCalled()
  expect(client.submitIntent).toHaveBeenCalledOnce()
})
