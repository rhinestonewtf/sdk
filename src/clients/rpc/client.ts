import {
  type Chain,
  createPublicClient,
  isAddressEqual,
  parseAbiItem,
} from 'viem'
import { getChainById } from '../../chains/catalog'
import type { EvmChainReference } from '../../chains/types'
import type {
  IntentExecutionPort,
  IntentExecutionReadPort,
  RpcPort,
  RpcReadPort,
} from './port'
import { createRpcTransport } from './transport'
import type { ContractRead, RpcProvider } from './types'

const intentExecuted = parseAbiItem(
  'event IntentExecuted(address account, uint256 nonce)',
)

export function createRpcReadPort(
  chain: Chain,
  provider: RpcProvider,
): RpcReadPort & IntentExecutionReadPort {
  const client = createPublicClient({
    chain,
    transport: createRpcTransport(chain.id, provider),
  })
  const read = async <TResult>(
    request: ContractRead<TResult>,
    blockNumber?: bigint,
  ): Promise<TResult> =>
    client.readContract({
      address: request.address,
      abi: request.abi,
      functionName: request.functionName,
      ...(request.args ? { args: request.args } : {}),
      ...(blockNumber === undefined ? {} : { blockNumber }),
    } as never) as Promise<TResult>

  return {
    getHead: (blockTag) => client.getBlock({ blockTag }),
    findExecution: async ({ executor, account, nonce, fromBlock, toBlock }) => {
      const logs = await client.getLogs({
        address: executor,
        event: intentExecuted,
        fromBlock,
        toBlock,
        strict: true,
      })
      return logs.find(
        (log) =>
          !log.removed &&
          isAddressEqual(log.address, executor) &&
          log.args.nonce === nonce &&
          isAddressEqual(log.args.account, account),
      )?.transactionHash
    },
    getCode: async (context, address) => ({
      code: await client.getCode({
        address,
        ...(context.blockNumber === undefined
          ? {}
          : { blockNumber: context.blockNumber }),
      }),
    }),
    getTransactionCount: async (context, address) =>
      BigInt(
        await client.getTransactionCount({
          address,
          ...(context.blockNumber === undefined
            ? {}
            : { blockNumber: context.blockNumber }),
        }),
      ),
    readContract: (context, request) => read(request, context.blockNumber),
    multicall: async <TResults extends readonly unknown[]>(
      context: Parameters<RpcReadPort['multicall']>[0],
      requests: Parameters<RpcReadPort['multicall']>[1],
    ): Promise<TResults> => {
      if (requests.length === 0) return [] as unknown as TResults
      const results = await client.multicall({
        contracts: requests.map((request) => ({
          address: request.address,
          abi: request.abi,
          functionName: request.functionName,
          ...(request.args ? { args: request.args } : {}),
        })),
        allowFailure: true,
        batchSize: 0,
        ...(context.blockNumber === undefined
          ? {}
          : { blockNumber: context.blockNumber }),
      })
      return results.map((result) =>
        result.status === 'success'
          ? { result: result.result }
          : { error: result.error },
      ) as unknown as TResults
    },
  }
}

export function createRpcPort(
  provider: RpcProvider,
): RpcPort & IntentExecutionPort {
  const readers = new Map<number, RpcReadPort & IntentExecutionReadPort>()
  return {
    forChain: (chain: EvmChainReference) => {
      const existing = readers.get(chain.id)
      if (existing) return existing
      const reader = createRpcReadPort(getChainById(chain.id), provider)
      readers.set(chain.id, reader)
      return reader
    },
  }
}
