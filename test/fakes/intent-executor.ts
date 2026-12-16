import {
  type Address,
  encodeAbiParameters,
  type Hash,
  type Hex,
  keccak256,
  parseAbiParameters,
  toEventSelector,
  toHex,
} from 'viem'

export const executor = '0xbf9b5b917a83f8adac17b0752846d41d8d7b7e17'
export const intentExecuted = toEventSelector('IntentExecuted(address,uint256)')

type ExecutedLog = {
  readonly address: Address
  readonly account: Address
  readonly nonce: bigint
  readonly blockNumber: bigint
  readonly transactionHash: Hash
  readonly removed?: boolean
}

export function fill(
  execution: { readonly account: Address; readonly intentId: bigint },
  blockNumber: bigint,
  overrides: Partial<ExecutedLog> = {},
): ExecutedLog {
  return {
    address: executor,
    account: execution.account,
    nonce: execution.intentId,
    blockNumber,
    transactionHash: keccak256(toHex(execution.intentId)),
    ...overrides,
  }
}

export function fakeExecutorChain() {
  const chain = {
    latest: { number: 17n, timestamp: 0n },
    finalized: { number: 0n, timestamp: 0n },
    logs: [] as ExecutedLog[],
    stalled: false,
  }
  const responses = {
    eth_getCode: '0x6000',
    eth_getBlockByNumber([tag]: readonly unknown[]) {
      if (chain.stalled) return new Promise(() => {})
      const { number, timestamp } =
        tag === 'finalized' ? chain.finalized : chain.latest
      return {
        number: toHex(number),
        hash: keccak256(toHex(number)),
        timestamp: toHex(timestamp),
      }
    },
    eth_getLogs([filter]: readonly unknown[]) {
      const { fromBlock, toBlock } = filter as { fromBlock: Hex; toBlock: Hex }
      return chain.logs
        .filter(
          ({ blockNumber }) =>
            blockNumber >= BigInt(fromBlock) && blockNumber <= BigInt(toBlock),
        )
        .map((log) => ({
          address: log.address,
          topics: [intentExecuted],
          data: encodeAbiParameters(parseAbiParameters('address, uint256'), [
            log.account,
            log.nonce,
          ]),
          blockNumber: toHex(log.blockNumber),
          blockHash: keccak256(toHex(log.blockNumber)),
          transactionHash: log.transactionHash,
          transactionIndex: '0x0',
          logIndex: '0x0',
          removed: log.removed ?? false,
        }))
    },
  }
  return { chain, responses }
}
