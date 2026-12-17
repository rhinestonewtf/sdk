import { type Address, isAddress, isAddressEqual, isHex } from 'viem'
import { publicKeyToAddress } from 'viem/utils'
import {
  locatePairedSwig,
  locateReservedSwig,
  locateSwigWallet,
} from '../accounts/solana/address'
import { type SolanaAddress, solanaAddress } from '../chains/non-evm'
import { InvalidAccountConfigError } from '../errors/capability'
import type { SolanaAccountConfig, SolanaOwner } from './account'
import { exactKeys, record } from './validate'

function parseAddress(value: unknown, label: string): SolanaAddress {
  try {
    return solanaAddress(typeof value === 'string' ? value : '')
  } catch {
    throw new InvalidAccountConfigError(
      `${label} must be a valid Solana address`,
    )
  }
}

function parseOwner(value: unknown): SolanaOwner {
  const owner = record(value, 'managed Solana owner')
  exactKeys(owner, ['type', 'account'], 'managed Solana owner')
  const account = record(owner.account, 'managed Solana owner account')
  if (
    (owner.type === 'ecdsa' &&
      typeof account.address === 'string' &&
      isAddress(account.address)) ||
    (owner.type === 'passkey' &&
      account.type === 'webAuthn' &&
      typeof account.id === 'string' &&
      account.id.length > 0 &&
      typeof account.sign === 'function' &&
      typeof account.publicKey === 'string')
  ) {
    return Object.freeze({ type: owner.type, account }) as SolanaOwner
  }
  throw new InvalidAccountConfigError(
    'Use a viem ECDSA account or a WebAuthn passkey as `solana.owner`.',
  )
}

function deriveSwig(owner: SolanaOwner) {
  if (owner.type === 'passkey') {
    const swig = locateReservedSwig({
      kind: 'secp256r1',
      publicKey: owner.account.publicKey,
    })
    if (!swig) {
      throw new InvalidAccountConfigError(
        "The passkey's public key is not a point on P-256.",
      )
    }
    return swig
  }
  if (
    !('publicKey' in owner.account) ||
    owner.account.publicKey === undefined
  ) {
    return undefined
  }
  const { publicKey } = owner.account
  if (
    !isHex(publicKey) ||
    publicKey.length !== 132 ||
    !publicKey.startsWith('0x04')
  ) {
    throw new InvalidAccountConfigError(
      'Use an uncompressed secp256k1 `publicKey` for the ECDSA owner.',
    )
  }
  if (!isAddressEqual(publicKeyToAddress(publicKey), owner.account.address)) {
    throw new InvalidAccountConfigError(
      "The ECDSA owner's `publicKey` does not belong to its `address`.",
    )
  }
  const swig = locateReservedSwig({
    kind: 'secp256k1',
    publicKey,
  })
  if (!swig) {
    throw new InvalidAccountConfigError(
      "The ECDSA owner's public key is not a point on secp256k1.",
    )
  }
  return swig
}

function assertNotPairedWallet(
  swig: SolanaAddress,
  addresses: readonly Address[],
) {
  for (const address of new Set(addresses)) {
    for (const environment of ['development', 'production'] as const) {
      const paired = locatePairedSwig(environment, address)
      if (paired.wallet === swig) {
        throw new InvalidAccountConfigError(
          `\`solana.swig\` is the wallet of the Swig paired with ${address} in ${environment}: configure its state account, ${paired.swig}, instead.`,
        )
      }
    }
  }
}

interface ResolvedSolanaAccount {
  readonly config: Readonly<SolanaAccountConfig>
  readonly address: SolanaAddress
  readonly managed?: {
    readonly owner: SolanaOwner
    readonly swig: SolanaAddress
  }
}

export function resolveSolanaAccount(
  value: unknown,
  evmAddresses: () => readonly Address[],
): ResolvedSolanaAccount {
  const input = record(value, 'Solana configuration')
  if (Object.hasOwn(input, 'address')) {
    exactKeys(input, ['address'], 'Solana receiver')
    const address = parseAddress(input.address, 'Solana receiver address')
    return { config: Object.freeze({ address }), address }
  }
  exactKeys(input, ['owner', 'swig'], 'managed Solana')
  const owner = parseOwner(input.owner)
  const derived = deriveSwig(owner)
  if (input.swig === undefined) {
    if (!derived) {
      throw new InvalidAccountConfigError(
        'Without `solana.swig`, use a viem local account with an uncompressed `publicKey` to derive the Swig.',
      )
    }
    return {
      config: Object.freeze({ owner, swig: derived.swig }),
      address: derived.wallet,
      managed: { owner, swig: derived.swig },
    }
  }

  const swig = parseAddress(
    input.swig,
    '`solana.swig` (Swig state account address)',
  )
  if (swig === derived?.wallet) {
    throw new InvalidAccountConfigError(
      '`solana.swig` is the wallet of the Swig derived from the owner: omit `swig` to use that Swig.',
    )
  }
  const addresses = evmAddresses()
  assertNotPairedWallet(
    swig,
    owner.type === 'ecdsa' ? [...addresses, owner.account.address] : addresses,
  )
  return {
    config: Object.freeze({ owner, swig }),
    address: locateSwigWallet(swig).address,
    managed: { owner, swig },
  }
}
