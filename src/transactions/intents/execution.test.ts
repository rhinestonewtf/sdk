import {
  encodeAbiParameters,
  keccak256,
  parseAbiParameters,
  stringToHex,
} from 'viem'
import { base } from 'viem/chains'
import { describe, expect, test, vi } from 'vitest'
import { createFakeRpc } from '../../../test/fakes/rpc'
import { createOrchestratorV2Client } from '../../clients/orchestrator-v2/client'
import {
  IntentIdConflictError,
  IntentSubmissionFailedError,
} from '../../clients/orchestrator-v2/errors'
import type { OrchestratorV2Port } from '../../clients/orchestrator-v2/port'
import { createRpcReadPort } from '../../clients/rpc/client'
import type { IntentExecutionPort } from '../../clients/rpc/port'
import { submitExecution, waitForIntentExecution } from './execution'

const execution = {
  account: '0x00000000000000000000000000000000000000ab',
  executor: '0x0000000000000000000000000000000000000002',
  intentId: 2n ** 240n + 5n,
  fromBlock: 17n,
} as const
const transactionHash = keccak256(stringToHex('execution'))
const topic = keccak256(stringToHex('IntentExecuted(address,uint256)'))

function clock() {
  let time = 0
  return {
    now: () => time,
    sleep: async (milliseconds: number) => {
      time += milliseconds
    },
  }
}

describe('signed execution submission', () => {
  const signed = {
    account: execution.account,
    intentId: execution.intentId,
    call: { to: execution.executor, data: '0x1234' },
    expires: 100n,
  } as const
  const failed = new IntentSubmissionFailedError({
    message: 'not forwarded',
    traceId: 'first',
  })

  function context(failure: Error) {
    return {
      rpc: {
        getHead: vi
          .fn<IntentExecutionPort['getHead']>()
          .mockImplementation(async (tag) =>
            tag === 'latest'
              ? { number: 17n, timestamp: 98n }
              : { number: 20n, timestamp: 101n },
          ),
        findExecution: vi
          .fn<IntentExecutionPort['findExecution']>()
          .mockResolvedValue(undefined),
      },
      client: {
        submitIntent: vi
          .fn<OrchestratorV2Port['submitIntent']>()
          .mockRejectedValueOnce(failure)
          .mockImplementation(async ({ intentId }) => ({
            intentId,
            traceId: 'second',
          })),
      },
      chainId: 'eip155:8453' as const,
      clock: clock(),
      timeoutMs: 2_000,
    }
  }

  test.each([
    failed,
    new DOMException('deadline', 'TimeoutError'),
    new TypeError('fetch failed', {
      cause: { code: 'UND_ERR_HEADERS_TIMEOUT' },
    }),
  ])(
    'replaces the nonce only after a finalized empty window: %s',
    async (failure) => {
      const input = context(failure)
      const next = { ...signed, intentId: signed.intentId + 1n, expires: 200n }
      const result = await submitExecution(input, signed, async () => {
        expect(input.rpc.getHead).toHaveBeenLastCalledWith('finalized')
        expect(input.rpc.findExecution).toHaveBeenCalledWith({
          executor: execution.executor,
          account: execution.account,
          nonce: execution.intentId,
          fromBlock: 17n,
          toBlock: 20n,
        })
        return next
      })
      expect(
        input.client.submitIntent.mock.calls.map(([intent]) => intent.intentId),
      ).toEqual([signed.intentId, next.intentId])
      expect(result).toMatchObject({
        intentId: next.intentId,
        traceId: 'second',
      })
    },
  )

  test('recovers the original fill after an ambiguous failure', async () => {
    const input = context(failed)
    input.rpc.findExecution.mockResolvedValue(transactionHash)
    const replace = vi.fn(async () => signed)
    await expect(
      submitExecution(input, signed, replace),
    ).resolves.toMatchObject({
      intentId: signed.intentId,
      traceId: 'first',
      transactionHash,
    })
    expect(replace).not.toHaveBeenCalled()
    expect(input.client.submitIntent).toHaveBeenCalledOnce()
  })

  test.each([
    new IntentIdConflictError({ message: 'already exists' }),
    new DOMException('cancelled', 'AbortError'),
  ])('never re-signs after %s', async (failure) => {
    const input = context(failure)
    const replace = vi.fn(async () => signed)
    await expect(submitExecution(input, signed, replace)).rejects.toBe(failure)
    expect(input.rpc.findExecution).not.toHaveBeenCalled()
    expect(replace).not.toHaveBeenCalled()
  })

  test('does not replace a non-expiring signature or infer expiry from a stalled chain', async () => {
    const input = context(failed)
    const replace = vi.fn(async () => signed)
    const { expires: _, ...unbounded } = signed
    await expect(submitExecution(input, unbounded, replace)).rejects.toBe(
      failed,
    )
    input.client.submitIntent.mockRejectedValueOnce(failed)
    input.rpc.getHead.mockResolvedValue({ number: 17n, timestamp: 99n })
    await expect(submitExecution(input, signed, replace)).rejects.toBe(failed)
    expect(replace).not.toHaveBeenCalled()
  })

  test('a second failed submission never triggers a third signature', async () => {
    const input = context(failed)
    input.client.submitIntent.mockRejectedValueOnce(failed)
    const replace = vi.fn(async () => ({
      ...signed,
      intentId: signed.intentId + 1n,
      expires: 200n,
    }))
    await expect(submitExecution(input, signed, replace)).rejects.toBe(failed)
    expect(replace).toHaveBeenCalledOnce()
    expect(input.client.submitIntent).toHaveBeenCalledTimes(2)
  })
})

describe('IntentExecutor event tracking', () => {
  test('matches the emitter and both non-indexed fields, ignoring removed logs', async () => {
    const data = (account: `0x${string}`, nonce: bigint) =>
      encodeAbiParameters(parseAbiParameters('address, uint256'), [
        account,
        nonce,
      ])
    const { executor, account, intentId } = execution
    const log = {
      address: executor,
      topics: [topic],
      data: data(account, intentId),
      blockNumber: '0x11',
      transactionHash: keccak256(stringToHex('unrelated')),
      removed: false,
    }
    const head = { number: '0x11', timestamp: '0x1234' }
    const fake = await createFakeRpc({
      chainId: base.id,
      responses: {
        eth_getBlockByNumber: head,
        eth_getLogs: [
          { ...log, address: account },
          { ...log, data: data(executor, intentId) },
          { ...log, data: data(account, intentId + 1n) },
          { ...log, removed: true },
          { ...log, transactionHash },
        ],
      },
    })
    try {
      const rpc = createRpcReadPort(base, {
        kind: 'custom',
        urls: { [base.id]: fake.url },
      })
      const call = { to: executor, data: '0x1234' } as const
      const chainId = 'eip155:8453'
      const client = createOrchestratorV2Client({
        url: 'https://orchestrator.example',
        auth: { getHeaders: async () => ({}) },
        fetch: async (url, init) => {
          expect(url).toBe('https://orchestrator.example/intents')
          expect(JSON.parse(String(init?.body))).toEqual({
            intentId: intentId.toString(),
            leg: { type: 'evm', chainId, calls: [call] },
          })
          head.number = '0x12'
          return Response.json(
            { intentId: intentId.toString() },
            { status: 201 },
          )
        },
      })
      const submitted = await submitExecution(
        { rpc, client, chainId, clock: clock(), timeoutMs: 0 },
        { intentId, account, call },
      )
      await expect(
        waitForIntentExecution(rpc, submitted, clock(), 0),
      ).resolves.toEqual({
        status: 'executed',
        transactionHash,
      })
      expect(fake.requests.at(-1)).toMatchObject({
        method: 'eth_getLogs',
        params: [
          {
            address: executor,
            fromBlock: '0x11',
            toBlock: '0x12',
            topics: [topic],
          },
        ],
      })
    } finally {
      await fake.close()
    }
  })

  test('rescans the signed window on expiry to catch an earlier fill after a reorg', async () => {
    const rpc = {
      getHead: vi
        .fn<IntentExecutionPort['getHead']>()
        .mockResolvedValueOnce({ number: 20n, timestamp: 100n })
        .mockResolvedValueOnce({ number: 21n, timestamp: 101n }),
      findExecution: vi
        .fn<IntentExecutionPort['findExecution']>()
        .mockResolvedValueOnce(undefined)
        .mockImplementation(async ({ fromBlock, toBlock }) =>
          fromBlock <= 19n && toBlock >= 19n ? transactionHash : undefined,
        ),
    }
    await expect(
      waitForIntentExecution(
        rpc,
        { ...execution, expires: 100n },
        clock(),
        2_000,
      ),
    ).resolves.toEqual({ status: 'executed', transactionHash })
  })

  test('scans contiguous bounded ranges before reporting expiry', async () => {
    const ranges: [bigint, bigint][] = []
    const rpc: IntentExecutionPort = {
      getHead: async () => ({ number: 2017n, timestamp: 101n }),
      findExecution: async ({ fromBlock, toBlock }) => {
        ranges.push([fromBlock, toBlock])
        return undefined
      },
    }
    await expect(
      waitForIntentExecution(rpc, { ...execution, expires: 100n }, clock(), 0),
    ).resolves.toEqual({ status: 'expired' })
    expect(ranges).toEqual([
      [17n, 1016n],
      [1017n, 2016n],
      [2017n, 2017n],
    ])
  })

  test.each([{}, { expires: 100n }])(
    'never treats a local timeout as expiry: %o',
    async (expiry) => {
      const rpc = {
        getHead: async () => ({ number: 17n, timestamp: 100n }),
        findExecution: vi.fn(async () => undefined),
      }
      await expect(
        waitForIntentExecution(
          rpc,
          { ...execution, ...expiry },
          clock(),
          2_500,
        ),
      ).resolves.toEqual({ status: 'timeout' })
      expect(rpc.findExecution).toHaveBeenCalledOnce()
    },
  )

  test('cannot declare expiry when the log query failed', async () => {
    const rpc = {
      getHead: async () => ({ number: 18n, timestamp: 101n }),
      findExecution: async () => {
        throw new Error('RPC unavailable')
      },
    }
    await expect(
      waitForIntentExecution(rpc, { ...execution, expires: 100n }, clock(), 0),
    ).rejects.toThrow('RPC unavailable')
  })
})
