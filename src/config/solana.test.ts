import fc from 'fast-check'
import { toHex } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { describe, expect, test } from 'vitest'
import { signingPasskey } from '../../test/utils/passkeys'
import { InvalidAccountConfigError } from '../errors/capability'
import { resolveSolanaAccount } from './solana'

const noEvm = () => []

describe('Solana identity', () => {
  test('a receiver captures only its native address and never resolves an EVM account', () => {
    const address = '11111111111111111111111111111111'
    const receiver = { address }
    const captured = resolveSolanaAccount(receiver, () => {
      throw new Error('Unexpected EVM lookup')
    })
    receiver.address = ''
    expect(captured.address).toBe(address)
    expect(captured.config).toEqual({ address })
    expect(Object.isFrozen(captured.config)).toBe(true)
  })

  test.each([
    null,
    { owner: [] },
    { address: 'invalid' },
    { address: '11111111111111111111111111111111', owner: undefined },
    { owner: { type: 'ecdsa', account: undefined } },
  ])('rejects a malformed or ambiguous entry: %j', (entry) => {
    expect(() => resolveSolanaAccount(entry, noEvm)).toThrow(
      InvalidAccountConfigError,
    )
  })

  test('only the state address reopens an owner-derived Swig', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1 }), fc.boolean(), (seed, passkey) => {
        const privateKey = toHex(seed, { size: 32 })
        const owner = passkey
          ? { type: 'passkey', account: signingPasskey({ privateKey }).account }
          : { type: 'ecdsa', account: privateKeyToAccount(privateKey) }
        const { config, address } = resolveSolanaAccount({ owner }, noEvm)
        expect(config.swig).toBeDefined()
        expect(resolveSolanaAccount(config, noEvm).address).toBe(address)
        expect(() =>
          resolveSolanaAccount({ owner, swig: address }, noEvm),
        ).toThrow(InvalidAccountConfigError)
      }),
    )
  })

  test('an explicit state address cannot bypass owner key validation', () => {
    const swig = '7vQDpvZtkebG86pDVWMfWqPt5d463gFFXW9VcLRQsLoq'
    const account = privateKeyToAccount(toHex(1, { size: 32 }))
    const other = privateKeyToAccount(toHex(2, { size: 32 }))
    for (const owner of [
      { type: 'ecdsa', account: { ...account, publicKey: '0x04' } },
      { type: 'ecdsa', account: { ...account, publicKey: other.publicKey } },
      {
        type: 'passkey',
        account: {
          ...signingPasskey().account,
          publicKey: `0x04${'00'.repeat(64)}`,
        },
      },
    ]) {
      expect(() => resolveSolanaAccount({ owner, swig }, noEvm)).toThrow(
        InvalidAccountConfigError,
      )
    }
  })
})
