import { type Chain, createPublicClient } from 'viem'
import type { RpcReadPort } from './port'
import { createRpcTransport } from './transport'
import type { ContractRead, RpcProvider } from './types'

export function createChainClient(chain: Chain, provider: RpcProvider) {
  return createPublicClient({
    chain,
    transport: createRpcTransport(chain.id, provider),
  })
}

export function contractReads(
  client: ReturnType<typeof createChainClient>,
): RpcReadPort {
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
