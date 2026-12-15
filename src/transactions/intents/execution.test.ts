import {
  encodeAbiParameters,
  keccak256,
  parseAbiParameters,
  stringToHex,
} from 'viem'
import { base } from 'viem/chains'
import { describe, expect, test, vi } from 'vitest'
import { createFakeRpc } from '../../../test/fakes/rpc'
import { createRpcReadPort } from '../../clients/rpc/client'
import type { IntentExecutionPort } from '../../clients/rpc/port'
import { waitForIntentExecution } from './execution'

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
    const fake = await createFakeRpc({
      chainId: base.id,
      responses: {
        eth_getBlockByNumber: { number: '0x12', timestamp: '0x1234' },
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
      await expect(
        waitForIntentExecution(rpc, execution, clock(), 0),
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
