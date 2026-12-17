import { type Address, bytesToHex, type Hex, isAddressEqual } from 'viem'
import { publicKeyToAddress } from 'viem/utils'
import { uncompressedCurvePoint } from './keys'

const SWIG_DISCRIMINATOR = 1
const HEADER_LENGTH = 48
const POSITION_LENGTH = 16
const AUTHORITY_DATA_LENGTH = 40
const AUTHORITY_TYPES = { 3: 'secp256k1', 5: 'secp256r1' } as const

type SwigAuthorityKind = (typeof AUTHORITY_TYPES)[keyof typeof AUTHORITY_TYPES]

/** A Swig role that a secp256k1 or secp256r1 key signs for. */
interface SwigRole {
  readonly id: number
  readonly kind: SwigAuthorityKind
  /** The 33-byte compressed public key of the role's authority. */
  readonly publicKey: Hex
  /** The last counter the role consumed. The next signature must use one more. */
  readonly counter: number
}

interface SwigState {
  readonly version: 'v1' | 'v2'
  readonly roles: readonly SwigRole[]
}

type SwigSigner =
  | { readonly kind: 'secp256k1'; readonly address: Address }
  | { readonly kind: 'secp256r1'; readonly publicKey: Hex }

class SwigAccountDataError extends Error {
  constructor(reason: string) {
    super(`Invalid Swig account data: ${reason}`)
    this.name = 'SwigAccountDataError'
  }
}

function parseSwig(data: Uint8Array): SwigState {
  if (data.length < HEADER_LENGTH || data[0] !== SWIG_DISCRIMINATOR) {
    throw new SwigAccountDataError('not a Swig state account')
  }
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const count = view.getUint16(34, true)
  const window = view.getUint32(40, true)
  const roles: SwigRole[] = []
  let cursor = HEADER_LENGTH
  for (let index = 0; index < count; index++) {
    if (cursor + POSITION_LENGTH > data.length) {
      throw new SwigAccountDataError('role position out of bounds')
    }
    const type = view.getUint16(cursor, true)
    const authorityLength = view.getUint16(cursor + 2, true)
    const id = view.getUint32(cursor + 8, true)
    const boundary = HEADER_LENGTH + view.getUint32(cursor + 12, true)
    const start = cursor + POSITION_LENGTH
    if (boundary < start + authorityLength || boundary > data.length) {
      throw new SwigAccountDataError('role boundary out of bounds')
    }
    const kind = AUTHORITY_TYPES[type as keyof typeof AUTHORITY_TYPES]
    if (kind && authorityLength >= AUTHORITY_DATA_LENGTH) {
      roles.push({
        id,
        kind,
        publicKey: bytesToHex(data.subarray(start, start + 33)),
        counter: view.getUint32(start + 36, true),
      })
    }
    cursor = boundary
  }
  return {
    version: (window & 0xff) !== 0 && window >>> 8 === 0 ? 'v2' : 'v1',
    roles,
  }
}

function findSwigRole(
  state: SwigState,
  signer: SwigSigner,
): SwigRole | undefined {
  return state.roles.find((role) => {
    if (role.kind !== signer.kind) return false
    if (signer.kind === 'secp256r1') {
      return role.publicKey === signer.publicKey.toLowerCase()
    }
    const point = uncompressedCurvePoint('secp256k1', role.publicKey)
    return (
      point !== undefined &&
      isAddressEqual(publicKeyToAddress(point), signer.address)
    )
  })
}

export type { SwigRole }
export { findSwigRole, parseSwig }
