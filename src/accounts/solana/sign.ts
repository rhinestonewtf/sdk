import { base58 } from '@scure/base'
import { bytesToHex, keccak256, sha256 } from 'viem'
import { type SolanaAddress, solanaAddress } from '../../chains/non-evm'
import { SWIG_PROGRAM_ADDRESS } from './address'

const SYSTEM_PROGRAM = solanaAddress('11111111111111111111111111111111')
const TOKEN_PROGRAM = solanaAddress(
  'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
)
const RENT_SYSVAR = solanaAddress('SysvarRent111111111111111111111111111111111')
const INSTRUCTIONS_SYSVAR = solanaAddress(
  'Sysvar1nstructions1111111111111111111111111',
)
const SECP256R1_PROGRAM = solanaAddress(
  'Secp256r1SigVerify1111111111111111111111111',
)
const SIGN_V2 = 11
const SYNC_NATIVE = 17
const SECP256K1_PREFIX = new TextEncoder().encode(
  '\x19Ethereum Signed Message:\n64',
)
const WEBAUTHN_RAW_CLIENT_DATA = 2
const SECP256R1_PAYLOAD_LENGTH = 17
const SECP256R1_HEADER_LENGTH = 16
const NO_INSTRUCTION = 0xffff

interface SwigAccountMeta {
  readonly pubkey: SolanaAddress
  readonly isSigner: boolean
  readonly isWritable: boolean
}

interface SwigInstruction {
  readonly programId: SolanaAddress
  readonly accounts: readonly SwigAccountMeta[]
  readonly data: Uint8Array
}

interface SwigSignRequest {
  readonly swig: SolanaAddress
  readonly wallet: SolanaAddress
  readonly roleId: number
  readonly kind: 'secp256k1' | 'secp256r1'
  readonly instructions: readonly SwigInstruction[]
  readonly slot: bigint
  /** The counter this signature consumes: the role's stored counter plus one. */
  readonly counter: number
}

interface SwigSignPayload {
  readonly request: SwigSignRequest
  readonly accounts: readonly SwigAccountMeta[]
  readonly compactInstructions: Uint8Array
  /**
   * What the authority signs: the digest's hex text for secp256k1, signed as
   * an EIP-191 message, or the digest itself as the WebAuthn challenge.
   */
  readonly message: Uint8Array
}

interface WebAuthnAssertion {
  /** The 33-byte compressed P-256 public key the role stores. */
  readonly publicKey: Uint8Array
  /** The 64-byte `r‖s` signature with a low `s`. */
  readonly signature: Uint8Array
  readonly authenticatorData: Uint8Array
  readonly clientDataJSON: Uint8Array
}

type MutableMeta = {
  -readonly [K in keyof SwigAccountMeta]: SwigAccountMeta[K]
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const result = new Uint8Array(
    parts.reduce((length, part) => length + part.length, 0),
  )
  let offset = 0
  for (const part of parts) {
    result.set(part, offset)
    offset += part.length
  }
  return result
}

function u16(value: number): Uint8Array {
  if (!Number.isInteger(value) || value < 0 || value > 0xffff) {
    throw new RangeError(`Swig instruction field ${value} exceeds u16`)
  }
  return Uint8Array.of(value & 0xff, value >> 8)
}

function u32(value: number): Uint8Array {
  const bytes = new Uint8Array(4)
  new DataView(bytes.buffer).setUint32(0, value, true)
  return bytes
}

function u64(value: bigint): Uint8Array {
  const bytes = new Uint8Array(8)
  new DataView(bytes.buffer).setBigUint64(0, value, true)
  return bytes
}

function u8(value: number): Uint8Array {
  if (!Number.isInteger(value) || value < 0 || value > 0xff) {
    throw new RangeError(`Swig instruction field ${value} exceeds u8`)
  }
  return Uint8Array.of(value)
}

function isSyncNative(instruction: SwigInstruction): boolean {
  return (
    instruction.programId === TOKEN_PROGRAM &&
    instruction.data.length === 1 &&
    instruction.data[0] === SYNC_NATIVE
  )
}

function isSystemTransfer(instruction: SwigInstruction): boolean {
  const [a, b, c, d] = instruction.data
  return (
    instruction.programId === SYSTEM_PROGRAM &&
    instruction.data.length >= 4 &&
    a === 2 &&
    b === 0 &&
    c === 0 &&
    d === 0
  )
}

function compact(request: SwigSignRequest) {
  const readonly = (pubkey: SolanaAddress): MutableMeta => ({
    pubkey,
    isSigner: false,
    isWritable: false,
  })
  const writable = (pubkey: SolanaAddress): MutableMeta => ({
    pubkey,
    isSigner: false,
    isWritable: true,
  })
  const accounts: MutableMeta[] = [
    writable(request.swig),
    writable(request.wallet),
    ...(request.kind === 'secp256r1'
      ? [readonly(SYSTEM_PROGRAM), readonly(INSTRUCTIONS_SYSVAR)]
      : []),
  ]
  const positions = new Map(accounts.map((meta, index) => [meta.pubkey, index]))
  const pdas = new Set([request.swig, request.wallet])
  const encoded: Uint8Array[] = [u8(request.instructions.length)]
  let unbalanced = false
  for (const original of request.instructions) {
    const syncNative = isSyncNative(original)
    const instruction = syncNative
      ? { ...original, accounts: original.accounts.slice(0, 1) }
      : original
    const programIndex = accounts.length
    accounts.push(readonly(instruction.programId))
    const indices: number[] = []
    for (const account of instruction.accounts) {
      const isSigner = account.isSigner && !pdas.has(account.pubkey)
      const known = positions.get(account.pubkey)
      if (known === undefined) {
        positions.set(account.pubkey, accounts.length)
        indices.push(accounts.length)
        accounts.push({
          pubkey: account.pubkey,
          isSigner,
          isWritable: account.isWritable,
        })
        continue
      }
      const meta = accounts[known] as MutableMeta
      meta.isWritable ||= account.isWritable
      meta.isSigner ||= isSigner
      indices.push(known)
    }
    if (unbalanced) {
      if (syncNative) {
        let rent = positions.get(RENT_SYSVAR)
        if (rent === undefined) {
          rent = accounts.length
          positions.set(RENT_SYSVAR, rent)
          accounts.push(readonly(RENT_SYSVAR))
        }
        indices.push(rent)
      }
      indices.push(positions.get(request.swig) ?? 0)
      unbalanced = false
    }
    if (isSystemTransfer(instruction)) unbalanced = true
    encoded.push(
      u8(programIndex),
      u8(indices.length),
      ...indices.map(u8),
      u16(instruction.data.length),
      instruction.data,
    )
  }
  return { accounts, compactInstructions: concat(encoded) }
}

function accountsPayload(accounts: readonly SwigAccountMeta[]): Uint8Array {
  return concat(
    accounts.map((meta) =>
      concat([
        base58.decode(meta.pubkey),
        Uint8Array.of(meta.isWritable ? 1 : 0, meta.isSigner ? 1 : 0),
        new Uint8Array(6),
      ]),
    ),
  )
}

/** Build what a Swig role's authority signs to authorize `request`. */
function prepareSwigSign(request: SwigSignRequest): SwigSignPayload {
  const { accounts, compactInstructions } = compact(request)
  const signed = concat([
    compactInstructions,
    accountsPayload(accounts),
    u64(request.slot),
    u32(request.counter),
  ])
  const message =
    request.kind === 'secp256k1'
      ? new TextEncoder().encode(bytesToHex(sha256(signed, 'bytes')).slice(2))
      : keccak256(signed, 'bytes')
  return { request, accounts, compactInstructions, message }
}

function swigInstruction(
  payload: SwigSignPayload,
  authorityPayload: Uint8Array,
): SwigInstruction {
  return {
    programId: SWIG_PROGRAM_ADDRESS,
    accounts: payload.accounts.map((meta) => ({ ...meta })),
    data: concat([
      u16(SIGN_V2),
      u16(payload.compactInstructions.length),
      u32(payload.request.roleId),
      payload.compactInstructions,
      authorityPayload,
    ]),
  }
}

/** The Swig instruction a 65-byte secp256k1 signature of `payload.message` authorizes. */
function assembleSecp256k1(
  payload: SwigSignPayload,
  signature: Uint8Array,
): readonly SwigInstruction[] {
  if (signature.length !== 65) {
    throw new RangeError('A secp256k1 Swig signature must be 65 bytes')
  }
  const { slot, counter } = payload.request
  return [
    swigInstruction(
      payload,
      concat([u64(slot), u32(counter), signature, SECP256K1_PREFIX]),
    ),
  ]
}

/** The precompile and Swig instructions a WebAuthn assertion authorizes. */
function assembleSecp256r1(
  payload: SwigSignPayload,
  assertion: WebAuthnAssertion,
): readonly SwigInstruction[] {
  const sysvar = payload.accounts.findIndex(
    (meta) => meta.pubkey === INSTRUCTIONS_SYSVAR,
  )
  const authority = new Uint8Array(SECP256R1_PAYLOAD_LENGTH)
  authority.set(u64(payload.request.slot), 0)
  authority.set(u32(payload.request.counter), 8)
  authority[12] = sysvar
  const verified = concat([
    assertion.authenticatorData,
    sha256(assertion.clientDataJSON, 'bytes'),
  ])
  const keyOffset = SECP256R1_HEADER_LENGTH
  const signatureOffset = keyOffset + assertion.publicKey.length
  const messageOffset = signatureOffset + assertion.signature.length
  return [
    {
      programId: SECP256R1_PROGRAM,
      accounts: [],
      data: concat([
        Uint8Array.of(1, 0),
        u16(signatureOffset),
        u16(NO_INSTRUCTION),
        u16(keyOffset),
        u16(NO_INSTRUCTION),
        u16(messageOffset),
        u16(verified.length),
        u16(NO_INSTRUCTION),
        assertion.publicKey,
        assertion.signature,
        verified,
      ]),
    },
    swigInstruction(
      payload,
      concat([
        authority,
        u16(WEBAUTHN_RAW_CLIENT_DATA),
        u16(assertion.authenticatorData.length),
        assertion.authenticatorData,
        u16(assertion.clientDataJSON.length),
        assertion.clientDataJSON,
      ]),
    ),
  ]
}

export type { SwigInstruction, SwigSignPayload }
export { assembleSecp256k1, assembleSecp256r1, prepareSwigSign }
