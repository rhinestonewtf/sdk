import type { Chain } from 'viem'

type SolanaCaip2ChainId = `solana:${string}`
type TronCaip2ChainId = `tron:${string}`
interface NativeCurrency {
  readonly name: string
  readonly symbol: string
  readonly decimals: number
}

type NonEvmAddress = string

declare const solanaAddressBrand: unique symbol

/** A canonical base58-encoded 32-byte Solana address. */
type SolanaAddress = string & { readonly [solanaAddressBrand]: true }

interface NonEvmChainBase {
  readonly name: string
  readonly nativeCurrency: NativeCurrency
  readonly testnet?: boolean
}

interface SolanaChain extends NonEvmChainBase {
  readonly caip2: SolanaCaip2ChainId
  readonly kind: 'svm'
}

interface TronChain extends NonEvmChainBase {
  readonly caip2: TronCaip2ChainId
  readonly kind: 'tvm'
}

type NonEvmChain = SolanaChain | TronChain
type DestinationChain = Chain | NonEvmChain

/** One account referenced by a Solana instruction. */
interface SolanaAccountMeta {
  /** Account address, base58. */
  pubkey: string
  /** Whether the instruction requires this account to sign. */
  isSigner: boolean
  /** Whether the instruction writes to this account. */
  isWritable: boolean
}

/**
 * A Solana instruction in the JSON shape Jupiter's `/swap-instructions`
 * returns, which is also what `@solana/web3.js` serializes to.
 */
interface SolanaInstruction {
  /** Program to invoke, base58. */
  programId: string
  /** Accounts the instruction reads or writes, in the order the program expects. */
  accounts: readonly SolanaAccountMeta[]
  /** Instruction data, base64. */
  data: string
}

/**
 * A `@solana/web3.js` `TransactionInstruction`, accepted structurally so the
 * SDK takes on no Solana runtime dependency.
 */
interface SolanaProgramInstruction {
  programId: string | { toBase58(): string }
  keys: readonly {
    pubkey: string | { toBase58(): string }
    isSigner: boolean
    isWritable: boolean
  }[]
  data: Uint8Array
}

/**
 * An instruction as Solana tooling produces it: the wire JSON shape or a
 * `@solana/web3.js` instruction object. `@solana/kit` instructions are not
 * accepted — convert them to either form first.
 */
type SolanaInstructionInput = SolanaInstruction | SolanaProgramInstruction

const BASE58_ALPHABET =
  '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'

/** Validate and brand a canonical Solana address. */
function solanaAddress(value: string): SolanaAddress {
  if (!value) throw new TypeError('Invalid Solana address: expected 32 bytes')
  let number = 0n
  for (const character of value) {
    const digit = BASE58_ALPHABET.indexOf(character)
    if (digit < 0) {
      throw new TypeError('Invalid Solana address: expected canonical base58')
    }
    number = number * 58n + BigInt(digit)
  }
  let decodedLength = 0
  for (let remaining = number; remaining > 0n; remaining >>= 8n) decodedLength++
  const leadingZeroes = value.length - value.replace(/^1+/, '').length
  if (decodedLength + leadingZeroes !== 32) {
    throw new TypeError('Invalid Solana address: expected 32 bytes')
  }
  return value as SolanaAddress
}

const solanaMainnet = {
  name: 'Solana',
  caip2: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp',
  kind: 'svm',
  nativeCurrency: { name: 'Solana', symbol: 'SOL', decimals: 9 },
} satisfies SolanaChain

const solanaDevnet = {
  name: 'Solana Devnet',
  caip2: 'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1',
  kind: 'svm',
  nativeCurrency: { name: 'Solana', symbol: 'SOL', decimals: 9 },
  testnet: true,
} satisfies SolanaChain

const tronMainnet = {
  name: 'Tron',
  caip2: 'tron:mainnet',
  kind: 'tvm',
  nativeCurrency: { name: 'Tron', symbol: 'TRX', decimals: 6 },
} satisfies TronChain

export type {
  DestinationChain,
  NativeCurrency,
  NonEvmAddress,
  NonEvmChain,
  SolanaAccountMeta,
  SolanaAddress,
  SolanaChain,
  SolanaInstruction,
  SolanaInstructionInput,
  SolanaProgramInstruction,
  TronChain,
}
export { solanaAddress, solanaDevnet, solanaMainnet, tronMainnet }
