import { p256 } from '@noble/curves/nist'
import { secp256k1 } from '@noble/curves/secp256k1'
import { type Hex, hexToBytes } from 'viem'

export interface FakeSwigRole {
  readonly id: number
  readonly kind: 'secp256k1' | 'secp256r1'
  /** A 33-byte compressed key, or the private key it is derived from. */
  readonly publicKey?: Hex
  readonly privateKey?: Uint8Array
  readonly counter: number
}

export function compressedRoleKey(role: FakeSwigRole): Uint8Array {
  if (role.publicKey) return hexToBytes(role.publicKey)
  if (!role.privateKey) throw new Error('A fake Swig role needs a key')
  return role.kind === 'secp256k1'
    ? secp256k1.getPublicKey(role.privateKey, true)
    : p256.getPublicKey(role.privateKey, true)
}

/** A Swig state account in the program's layout, with no actions per role. */
export function swigAccountData(
  roles: readonly FakeSwigRole[],
  version: 'v1' | 'v2' = 'v2',
): Uint8Array {
  const header = new Uint8Array(48)
  const view = new DataView(header.buffer)
  header[0] = 1
  view.setUint16(34, roles.length, true)
  view.setUint32(36, roles.length, true)
  view.setUint32(40, version === 'v2' ? 254 : 0, true)
  const parts: Uint8Array[] = [header]
  let offset = 0
  for (const role of roles) {
    const entry = new Uint8Array(16 + 40)
    const entryView = new DataView(entry.buffer)
    entryView.setUint16(0, role.kind === 'secp256k1' ? 3 : 5, true)
    entryView.setUint16(2, 40, true)
    entryView.setUint32(8, role.id, true)
    offset += entry.length
    entryView.setUint32(12, offset, true)
    entry.set(compressedRoleKey(role), 16)
    entryView.setUint32(16 + 36, role.counter, true)
    parts.push(entry)
  }
  const data = new Uint8Array(
    parts.reduce((total, part) => total + part.length, 0),
  )
  let cursor = 0
  for (const part of parts) {
    data.set(part, cursor)
    cursor += part.length
  }
  return data
}

/** Set the stored counter of the role at `index`, as a landed signature does. */
export function withRoleCounter(
  data: Uint8Array,
  index: number,
  counter: number,
): Uint8Array {
  const copy = Uint8Array.from(data)
  new DataView(copy.buffer).setUint32(48 + index * 56 + 16 + 36, counter, true)
  return copy
}
