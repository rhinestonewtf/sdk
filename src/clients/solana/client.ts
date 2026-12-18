import { base58, base64 } from '@scure/base'
import type { FetchPort } from '../http/fetch'
import type { SolanaRpcPort, SolanaRpcReader } from './port'

export const SOLANA_RPC_URLS: Readonly<Record<string, string>> = {
  'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp':
    'https://api.mainnet-beta.solana.com',
  'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1': 'https://api.devnet.solana.com',
}

interface RpcResponse<T> {
  readonly result?: T
  readonly error?: { readonly code: number; readonly message: string }
}

interface RpcAccount {
  readonly value: {
    readonly owner: string
    readonly data: readonly [string, string]
  } | null
}

interface RpcSignature {
  readonly signature: string
  readonly slot: number
  readonly err: unknown
}

interface RpcTransaction {
  readonly transaction: {
    readonly message: {
      readonly accountKeys: readonly string[]
      readonly instructions: readonly {
        readonly programIdIndex: number
        readonly data: string
      }[]
    }
  }
}

export function createSolanaRpcPort(
  fetchPort: FetchPort = globalThis.fetch,
): SolanaRpcPort {
  return {
    forChain(chain): SolanaRpcReader {
      const url = SOLANA_RPC_URLS[chain]
      if (!url) throw new Error(`No Solana RPC endpoint is known for ${chain}.`)
      let id = 0
      const call = async <T>(method: string, params: unknown[]): Promise<T> => {
        id += 1
        const response = await fetchPort(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
        })
        if (!response.ok) {
          throw new Error(
            `Solana RPC ${method} failed with HTTP ${response.status}.`,
          )
        }
        const body = (await response.json()) as RpcResponse<T>
        if (body.error) {
          throw new Error(`Solana RPC ${method} failed: ${body.error.message}`)
        }
        return body.result as T
      }
      return {
        getSlot: async (commitment) =>
          BigInt(await call<number>('getSlot', [{ commitment }])),
        getAccount: async (address, commitment) => {
          const { value } = await call<RpcAccount>('getAccountInfo', [
            address,
            { encoding: 'base64', commitment },
          ])
          return value
            ? { owner: value.owner, data: base64.decode(value.data[0]) }
            : undefined
        },
        getSignatures: async (address, { commitment, limit, before }) => {
          const entries = await call<readonly RpcSignature[]>(
            'getSignaturesForAddress',
            [address, { commitment, limit, ...(before ? { before } : {}) }],
          )
          return entries.map((entry) => ({
            signature: entry.signature,
            slot: BigInt(entry.slot),
            failed: entry.err !== null && entry.err !== undefined,
          }))
        },
        getInstructions: async (signature, commitment) => {
          const result = await call<RpcTransaction | null>('getTransaction', [
            signature,
            { encoding: 'json', commitment, maxSupportedTransactionVersion: 0 },
          ])
          if (!result) return undefined
          const { accountKeys, instructions } = result.transaction.message
          return instructions.map((instruction) => ({
            programId: accountKeys[instruction.programIdIndex] ?? '',
            data: base58.decode(instruction.data),
          }))
        },
      }
    },
  }
}
