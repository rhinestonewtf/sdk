import { base58 } from '@scure/base'
import { type Address, hexToBytes, toHex } from 'viem'
import { describe, expect, test } from 'vitest'
import { type SolanaAddress, solanaAddress } from '../../chains/non-evm'
import {
  createProgramAddress,
  createSolanaSwigId,
  findProgramAddress,
  locatePairedSwig,
  locateReservedSwig,
  locateSwigById,
  locateSwigWallet,
  SWIG_PROGRAM_ADDRESS,
} from './address'

const EVM_ACCOUNT = '0x29b406a587dd2a8ba87b9431262ee4fe732f5f0b' as Address
const textEncoder = new TextEncoder()

describe('offline Swig address derivation', () => {
  test.each([
    {
      environment: 'development',
      id: '2d2272e0d48e718331c2150afd880b1ae7d182d3f014e04c3ef01b50c88c80ea',
      swig: '9fTE4gQnweN345EGzy6jnXNFW8VryvZ8QwLZqgBubmMs',
      swigBump: 255,
      wallet: 'DfBX7Po1bmnXt4GuEF3Eg5UYUHAjs9m5n8nbb9WUqgw2',
      walletBump: 255,
    },
    {
      environment: 'production',
      id: '30fd50cb7855b2b52bdfabc9e8a0a836759601221a1786c12c05a6f7004fdf83',
      swig: 'FyBHYpjLy285SdSq8wWZKRauQLsyWpwMXym5aiKBBRB9',
      swigBump: 255,
      wallet: '77XjxtFWGmYXGUBiWL4QkZqoEfoY65tFHUGhTW6aESdE',
      walletBump: 255,
    },
  ] as const)('recognizes the existing $environment wallet', (expected) => {
    const location = locatePairedSwig(expected.environment, EVM_ACCOUNT)

    expect(toHex(location.id).slice(2)).toBe(expected.id)
    expect(location).toMatchObject({
      swig: expected.swig,
      swigBump: expected.swigBump,
      wallet: expected.wallet,
      walletBump: expected.walletBump,
    })
    expect(base58.decode(location.swig)).toHaveLength(32)
    expect(base58.decode(location.wallet)).toHaveLength(32)
    expect(locateSwigWallet(solanaAddress(expected.swig))).toEqual({
      address: expected.wallet,
      bump: expected.walletBump,
    })
  })

  test('normalizes EVM address case before hashing', () => {
    const checksummed = '0x29B406A587dd2A8bA87b9431262eE4fe732f5f0B' as Address
    expect(locatePairedSwig('development', checksummed)).toEqual(
      locatePairedSwig('development', EVM_ACCOUNT),
    )
  })

  test('searches bumps downward until the hash is off curve', () => {
    const location = locateSwigById(
      hexToBytes(
        '0xd2d7d1f400a5e596e8a4e65b1ab1bea613b4188a1244ae135203562e70da498c',
      ),
    )
    const seeds = [textEncoder.encode('swig'), location.id]

    expect(location.swigBump).toBe(250)
    for (const bump of [255, 254, 253, 252, 251]) {
      expect(() =>
        createProgramAddress(
          [...seeds, Uint8Array.of(bump)],
          SWIG_PROGRAM_ADDRESS,
        ),
      ).toThrow('address must fall off the curve')
    }
    expect(
      createProgramAddress(
        [...seeds, Uint8Array.of(location.swigBump)],
        SWIG_PROGRAM_ADDRESS,
      ),
    ).toBe(location.swig)
  })

  test('preserves leading zero bytes in base58 output', () => {
    const result = findProgramAddress(
      [textEncoder.encode('leading-zero-136')],
      SWIG_PROGRAM_ADDRESS,
    )

    expect(result).toEqual({
      address: '14WbM1xzNei54pRHvcVH8gTkPvJx2gLLujim16xiYELX',
      bump: 255,
    })
    expect(base58.decode(result.address)).toHaveLength(32)
    expect(base58.decode(result.address)[0]).toBe(0)
  })

  test('enforces Solana PDA address and seed limits', () => {
    expect(() => createProgramAddress([], '1' as SolanaAddress)).toThrow(
      'expected 32 bytes',
    )
    expect(() =>
      createProgramAddress(
        Array.from({ length: 17 }, () => new Uint8Array()),
        SWIG_PROGRAM_ADDRESS,
      ),
    ).toThrow('expected at most 16')
    expect(() =>
      createProgramAddress([new Uint8Array(33)], SWIG_PROGRAM_ADDRESS),
    ).toThrow('at most 32 bytes')
    expect(() =>
      findProgramAddress(
        Array.from({ length: 16 }, () => new Uint8Array()),
        SWIG_PROGRAM_ADDRESS,
      ),
    ).toThrow('at most 15 before the bump')
    expect(() =>
      createProgramAddress(
        [],
        solanaAddress('11111111111111111111111111111111'),
      ),
    ).not.toThrow()
  })
})

describe('Swig id derivation', () => {
  // Derived independently with @swig-wallet/classic `findSwigPda`.
  test('matches the Swig program derivation for an arbitrary id', () => {
    expect(locateSwigById(new Uint8Array(32).fill(7))).toMatchObject({
      swig: '3wm644fHe3ekULLCPov4vkDeVCJEaQmnCfn5k2HhMS4B',
      wallet: 'C4PvoicLfj71bcjnvSWFKo3QeDP8AXJbUzZFQPvRf3xm',
    })
  })

  test.each([0, 31, 33])('rejects a %i-byte id', (length) => {
    expect(() => locateSwigById(new Uint8Array(length))).toThrow(
      'expected 32 bytes',
    )
  })

  test('mints a random 32-byte id with the addresses it derives', () => {
    const minted = createSolanaSwigId()
    const id = hexToBytes(minted.id)
    expect(id).toHaveLength(32)
    expect(locateSwigById(id)).toMatchObject({
      swig: minted.swig,
      wallet: minted.wallet,
    })
    expect(createSolanaSwigId().id).not.toBe(minted.id)
  })
})

describe('Swig reservation derivation', () => {
  // swig-wallet c64127837995 `interface/tests/data/reservation-v1.json`: each
  // curve's generator as the owner, at account index 0. `config` is the Swig,
  // `deposit` its wallet.
  const vectors = [
    {
      kind: 'secp256k1',
      publicKey:
        '0x0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798',
      uncompressed:
        '0x0479be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798483ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b8',
      swig: '7vQDpvZtkebG86pDVWMfWqPt5d463gFFXW9VcLRQsLoq',
      swigBump: 255,
      wallet: '4vzcpxuuBUovaEWG9ADk5zMhYAtYPfuMFj3f4G3SjMYs',
      walletBump: 255,
    },
    {
      kind: 'secp256r1',
      publicKey:
        '0x036b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296',
      uncompressed:
        '0x046b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c2964fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5',
      swig: 'F5DJQ8TKFBvmjQ8wkH4H4DxRrYJgcGDhTLTWCbZApJyx',
      swigBump: 255,
      wallet: '2E4ar4rbgHH5QyqMEEJvMWHp2Qp1emH9xuvFgN8gk753',
      walletBump: 255,
    },
  ] as const

  test.each(vectors)(
    'matches the Swig program vector for a $kind owner',
    (vector) => {
      const expected = {
        swig: vector.swig,
        swigBump: vector.swigBump,
        wallet: vector.wallet,
        walletBump: vector.walletBump,
      }
      expect(
        locateReservedSwig({ kind: vector.kind, publicKey: vector.publicKey }),
      ).toEqual(expected)
      expect(
        locateReservedSwig({
          kind: vector.kind,
          publicKey: vector.uncompressed,
        }),
      ).toEqual(expected)
    },
  )

  test('derives nothing for a key off its curve', () => {
    const [k1, r1] = vectors
    expect(
      locateReservedSwig({ kind: 'secp256r1', publicKey: k1.uncompressed }),
    ).toBeUndefined()
    expect(
      locateReservedSwig({ kind: 'secp256k1', publicKey: r1.uncompressed }),
    ).toBeUndefined()
  })
})
