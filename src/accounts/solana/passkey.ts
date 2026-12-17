import type { Hex } from 'viem'
import { InvalidSolanaTransactionArtifactError } from '../../errors/execution'
import { compressSec1PublicKey } from './keys'

/**
 * SEC1-compresses a P-256 public key: the 64-byte x‖y a viem WebAuthn
 * credential carries, or a 65-byte `0x04`-prefixed key. A 33-byte compressed
 * key is returned unchanged. Only the shape is checked, not that the point lies
 * on the curve.
 */
export function compressP256PublicKey(publicKey: Hex): Hex {
  const compressed = compressSec1PublicKey(publicKey)
  if (!compressed) {
    throw new InvalidSolanaTransactionArtifactError(
      'the passkey public key must be a 64-byte x‖y, 65-byte uncompressed or 33-byte compressed P-256 key',
    )
  }
  return compressed
}
