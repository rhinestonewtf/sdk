import { type Chain, isAddressEqual, parseAbiItem } from 'viem'
import { getChainById } from '../../chains/catalog'
import type { EvmChainReference } from '../../chains/types'
import type {
  IntentExecutionPort,
  IntentExecutionReadPort,
  RpcPort,
  RpcReadPort,
} from './port'
import { contractReads, createChainClient } from './reader'
import type { RpcProvider } from './types'

const intentExecuted = parseAbiItem(
  'event IntentExecuted(address account, uint256 nonce)',
)

export function createRpcReadPort(
  chain: Chain,
  provider: RpcProvider,
): RpcReadPort & IntentExecutionReadPort {
  const client = createChainClient(chain, provider)
  return {
    ...contractReads(client),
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
