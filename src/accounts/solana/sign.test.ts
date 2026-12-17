import { base58 } from '@scure/base'
import { getSwigCodec } from '@swig-wallet/coder'
import {
  getEvmPersonalSignPrefix,
  getSignInstructionContext,
  SolInstruction,
  Swig,
} from '@swig-wallet/lib'
import fc from 'fast-check'
import { bytesToHex, sha256 } from 'viem'
import { describe, expect, test } from 'vitest'
import { compressedRoleKey, swigAccountData } from '../../../test/fakes/swig'
import { type SolanaAddress, solanaAddress } from '../../chains/non-evm'
import { locateSwigWallet } from './address'
import {
  assembleSecp256k1,
  assembleSecp256r1,
  prepareSwigSign,
  type SwigInstruction,
} from './sign'
import { findSwigRole, parseSwig } from './swig'

const SYSTEM_PROGRAM = '11111111111111111111111111111111'
const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'
const RENT_SYSVAR = 'SysvarRent111111111111111111111111111111111'

const address = fc
  .uint8Array({ minLength: 32, maxLength: 32 })
  .map((bytes) => solanaAddress(base58.encode(bytes)))

const privateKey = fc.bigInt({ min: 1n, max: 2n ** 252n }).map((value) => {
  const bytes = new Uint8Array(32)
  new DataView(bytes.buffer).setBigUint64(24, value & 0xffffffffffffffffn)
  new DataView(bytes.buffer).setBigUint64(16, value >> 64n)
  bytes[0] = 1
  return bytes
})

function innerInstructions(swig: SolanaAddress, wallet: SolanaAddress) {
  const key = fc.oneof(
    { weight: 4, arbitrary: address },
    fc.constantFrom(
      swig,
      wallet,
      solanaAddress(SYSTEM_PROGRAM),
      solanaAddress(RENT_SYSVAR),
    ),
  )
  const meta = fc.record({
    pubkey: key,
    isSigner: fc.boolean(),
    isWritable: fc.boolean(),
  })
  const instruction = fc.oneof(
    fc.record({
      programId: fc.oneof(address, fc.constant(solanaAddress(SYSTEM_PROGRAM))),
      accounts: fc.array(meta, { maxLength: 5 }),
      data: fc.uint8Array({ maxLength: 40 }),
    }),
    fc.record({
      programId: fc.constant(solanaAddress(SYSTEM_PROGRAM)),
      accounts: fc.array(meta, { minLength: 2, maxLength: 2 }),
      data: fc
        .uint8Array({ minLength: 8, maxLength: 8 })
        .map((tail) => Uint8Array.from([2, 0, 0, 0, ...tail])),
    }),
    fc.record({
      programId: fc.constant(solanaAddress(TOKEN_PROGRAM)),
      accounts: fc.array(meta, { minLength: 1, maxLength: 3 }),
      data: fc.constant(Uint8Array.of(17)),
    }),
  )
  return fc.array(instruction, { minLength: 1, maxLength: 6 })
}

function referenceInstructions(instructions: readonly SwigInstruction[]) {
  return instructions.map((instruction) =>
    SolInstruction.from({
      programId: instruction.programId,
      keys: instruction.accounts.map((meta) => ({ ...meta })),
      data: instruction.data,
    } as never),
  )
}

function plain(
  instructions: readonly {
    programId: { toBase58(): string } | string
    keys?: readonly {
      pubkey: { toBase58(): string }
      isSigner: boolean
      isWritable: boolean
    }[]
    accounts?: readonly {
      pubkey: string
      isSigner: boolean
      isWritable: boolean
    }[]
    data: Uint8Array
  }[],
) {
  return instructions.map((instruction) => ({
    programId:
      typeof instruction.programId === 'string'
        ? instruction.programId
        : instruction.programId.toBase58(),
    accounts: (instruction.keys ?? instruction.accounts ?? []).map((meta) => ({
      pubkey:
        typeof meta.pubkey === 'string' ? meta.pubkey : meta.pubkey.toBase58(),
      isSigner: meta.isSigner,
      isWritable: meta.isWritable,
    })),
    data: bytesToHex(instruction.data),
  }))
}

function webAuthnSuffix(authenticatorData: Uint8Array, clientData: Uint8Array) {
  const u16 = (value: number) => Uint8Array.of(value & 0xff, value >> 8)
  return Uint8Array.from([
    ...u16(2),
    ...u16(authenticatorData.length),
    ...authenticatorData,
    ...u16(clientData.length),
    ...clientData,
  ])
}

const scenario = fc
  .tuple(
    address,
    fc.constantFrom('secp256k1' as const, 'secp256r1' as const),
    privateKey,
    fc.integer({ min: 0, max: 2 ** 32 - 2 }),
    fc.integer({ min: 0, max: 1000 }),
    fc.bigInt({ min: 0n, max: 2n ** 63n }),
  )
  .chain(([swig, kind, key, counter, id, slot]) => {
    const wallet = locateSwigWallet(swig).address
    return fc.record({
      swig: fc.constant(swig),
      wallet: fc.constant(wallet),
      role: fc.constant({ id, kind, privateKey: key, counter }),
      slot: fc.constant(slot),
      instructions: innerInstructions(swig, wallet),
      signature: fc.uint8Array({ minLength: 65, maxLength: 65 }),
      authenticatorData: fc.uint8Array({ minLength: 37, maxLength: 64 }),
      clientDataJSON: fc
        .string({ minLength: 1, maxLength: 120 })
        .map((text) => new TextEncoder().encode(text)),
    })
  })

describe('Swig sign_v2 matches @swig-wallet/lib byte for byte', () => {
  test('for secp256k1 and secp256r1 roles over arbitrary instructions', async () => {
    await fc.assert(
      fc.asyncProperty(scenario, async (input) => {
        const { swig, wallet, role } = input
        const account = swigAccountData([role])
        const reference = new Swig(swig, getSwigCodec().decode(account))
        const state = parseSwig(account)
        expect(state.version).toBe(reference.accountVersion())
        const [parsed] = state.roles
        expect(parsed?.counter).toBe(role.counter)

        const payload = prepareSwigSign({
          swig,
          wallet,
          roleId: role.id,
          kind: role.kind,
          instructions: input.instructions,
          slot: input.slot,
          counter: role.counter + 1,
        })
        const verified = Uint8Array.from([
          ...input.authenticatorData,
          ...sha256(input.clientDataJSON, 'bytes'),
        ])
        let message: Uint8Array | undefined
        const context = await getSignInstructionContext(
          reference,
          role.id,
          referenceInstructions(input.instructions),
          false,
          {
            payer: locateSwigWallet(wallet).address,
            currentSlot: input.slot,
            signingFn: async (requested: Uint8Array) => {
              message = requested
              return role.kind === 'secp256k1'
                ? {
                    signature: input.signature,
                    prefix: getEvmPersonalSignPrefix(requested.length),
                  }
                : {
                    signature: input.signature.subarray(0, 64),
                    prefix: webAuthnSuffix(
                      input.authenticatorData,
                      input.clientDataJSON,
                    ),
                    message: verified,
                  }
            },
          } as never,
        )
        const ours =
          role.kind === 'secp256k1'
            ? assembleSecp256k1(payload, input.signature)
            : assembleSecp256r1(payload, {
                publicKey: compressedRoleKey(role),
                signature: input.signature.subarray(0, 64),
                authenticatorData: input.authenticatorData,
                clientDataJSON: input.clientDataJSON,
              })

        expect(message && bytesToHex(message)).toBe(bytesToHex(payload.message))
        expect(plain(ours)).toEqual(plain(context.getWeb3Instructions()))
      }),
      { numRuns: 150 },
    )
  })
})

describe('Swig state parsing matches @swig-wallet/lib', () => {
  const role = fc.record({
    id: fc.integer({ min: 0, max: 2 ** 32 - 1 }),
    kind: fc.constantFrom('secp256k1' as const, 'secp256r1' as const),
    privateKey,
    counter: fc.integer({ min: 0, max: 2 ** 32 - 1 }),
  })

  test('reads every role, its key and its counter, and finds the owner by key', () => {
    fc.assert(
      fc.property(
        fc.array(role, { minLength: 1, maxLength: 4 }),
        fc.constantFrom('v1' as const, 'v2' as const),
        address,
        (roles, version, swig) => {
          const account = swigAccountData(roles, version)
          const reference = new Swig(swig, getSwigCodec().decode(account))
          const state = parseSwig(account)

          expect(state.version).toBe(reference.accountVersion())
          expect(
            state.roles.map(({ id, kind, publicKey, counter }) => ({
              id,
              kind,
              publicKey,
              next: counter + 1,
            })),
          ).toEqual(
            reference.roles.map((entry) => {
              const authority = entry.authority as unknown as {
                publicKeyBytes: Uint8Array
                odometer(): number
              }
              return {
                id: entry.id,
                kind: entry.authorityType === 3 ? 'secp256k1' : 'secp256r1',
                publicKey: bytesToHex(authority.publicKeyBytes),
                next: authority.odometer(),
              }
            }),
          )
          for (const entry of reference.roles) {
            const authority = entry.authority as unknown as {
              secp256k1AddressString?: `0x${string}`
              publicKeyBytes: Uint8Array
            }
            const first = state.roles.find(
              (candidate) =>
                candidate.publicKey === bytesToHex(authority.publicKeyBytes) &&
                candidate.kind ===
                  (entry.authorityType === 3 ? 'secp256k1' : 'secp256r1'),
            )
            const found = findSwigRole(
              state,
              entry.authorityType === 3
                ? {
                    kind: 'secp256k1',
                    address: authority.secp256k1AddressString as `0x${string}`,
                  }
                : {
                    kind: 'secp256r1',
                    publicKey: bytesToHex(authority.publicKeyBytes),
                  },
            )
            expect(found?.id).toBe(first?.id)
          }
        },
      ),
      { numRuns: 100 },
    )
  })

  test('refuses data that is not a Swig state account', () => {
    expect(() => parseSwig(new Uint8Array(47))).toThrow(
      'not a Swig state account',
    )
    const account = swigAccountData([
      {
        id: 0,
        kind: 'secp256k1',
        privateKey: Uint8Array.of(...new Uint8Array(31), 1),
        counter: 0,
      },
    ])
    expect(() => parseSwig(account.subarray(0, account.length - 1))).toThrow(
      'role boundary out of bounds',
    )
    const truncated = account.subarray(0, 50)
    expect(() => parseSwig(truncated)).toThrow('role position out of bounds')
  })
})
