import { base58, base64 } from '@scure/base'
import { SOLANA_RPC_URLS } from '../../src/clients/solana/client'

export interface FakeSolanaTransaction {
  readonly signature: string
  readonly slot: bigint
  readonly failed?: boolean
  readonly accounts: readonly string[]
  readonly instructions: readonly {
    readonly programId: string
    readonly data: Uint8Array
  }[]
}

interface FakeAccount {
  readonly owner: string
  readonly data: Uint8Array
}

export interface FakeSolanaRpc {
  readonly fetch: typeof fetch
  readonly requests: readonly { readonly method: string }[]
  readonly accounts: Map<string, FakeAccount>
  readonly transactions: FakeSolanaTransaction[]
  confirmed: bigint
  finalized: bigint
  /** Make everything confirmed so far final. */
  finalize(): void
}

export function createFakeSolanaRpc(
  url = SOLANA_RPC_URLS['solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1'],
): FakeSolanaRpc {
  const passthrough = globalThis.fetch
  const requests: { method: string }[] = []
  let finalizedAccounts = new Map<string, FakeAccount>()
  const rpc: FakeSolanaRpc = {
    requests,
    accounts: new Map(),
    transactions: [],
    confirmed: 1_000n,
    finalized: 1_000n,
    finalize() {
      rpc.finalized = rpc.confirmed
      finalizedAccounts = new Map(rpc.accounts)
    },
    fetch: (async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input instanceof Request ? input.url : input) !== url) {
        return passthrough(input, init)
      }
      const { id, method, params } = JSON.parse(String(init?.body))
      requests.push({ method })
      try {
        return Response.json({
          jsonrpc: '2.0',
          id,
          result: handle(method, params),
        })
      } catch (error) {
        return Response.json({
          jsonrpc: '2.0',
          id,
          error: { code: -32000, message: (error as Error).message },
        })
      }
    }) as typeof fetch,
  }

  function handle(method: string, params: never[]): unknown {
    const options = (params.at(-1) ?? {}) as {
      commitment?: string
      limit?: number
      before?: string
    }
    const final = options.commitment === 'finalized'
    switch (method) {
      case 'getSlot':
        return Number(final ? rpc.finalized : rpc.confirmed)
      case 'getAccountInfo': {
        const account = (final ? finalizedAccounts : rpc.accounts).get(
          params[0],
        )
        return {
          context: { slot: Number(final ? rpc.finalized : rpc.confirmed) },
          value: account
            ? {
                owner: account.owner,
                data: [base64.encode(account.data), 'base64'],
              }
            : null,
        }
      }
      case 'getSignaturesForAddress': {
        const visible = rpc.transactions
          .filter(
            (tx) =>
              tx.accounts.includes(params[0]) &&
              (!final || tx.slot <= rpc.finalized),
          )
          .sort((a, b) => Number(b.slot - a.slot))
        const start = options.before
          ? visible.findIndex((tx) => tx.signature === options.before) + 1
          : 0
        return visible
          .slice(start, start + (options.limit ?? 1000))
          .map((tx) => ({
            signature: tx.signature,
            slot: Number(tx.slot),
            err: tx.failed ? { InstructionError: [0, 'Custom'] } : null,
          }))
      }
      case 'getTransaction': {
        const tx = rpc.transactions.find(
          (entry) => entry.signature === params[0],
        )
        if (!tx) return null
        const keys = [
          ...new Set([
            ...tx.accounts,
            ...tx.instructions.map((instruction) => instruction.programId),
          ]),
        ]
        return {
          slot: Number(tx.slot),
          transaction: {
            message: {
              accountKeys: keys,
              instructions: tx.instructions.map((instruction) => ({
                programIdIndex: keys.indexOf(instruction.programId),
                accounts: [],
                data: base58.encode(instruction.data),
              })),
            },
          },
          meta: { err: tx.failed ? {} : null },
        }
      }
    }
    throw new Error(`Method ${method} is not faked`)
  }

  return rpc
}
