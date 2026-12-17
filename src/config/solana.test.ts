import fc from 'fast-check'
import { toHex } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { describe, expect, test } from 'vitest'
import { signingPasskey } from '../../test/utils/passkeys'
import { InvalidAccountConfigError } from '../errors/index'
import { RhinestoneSDK } from '../index'
import { type SolanaOwner, solanaAddress } from '../solana/index'

const sdk = new RhinestoneSDK({ auth: { mode: 'apiKey', apiKey: 'offline' } })

describe('Solana identity', () => {
  test('changing the input cannot redirect a Solana receiver', async () => {
    const address = solanaAddress('11111111111111111111111111111111')
    const receiver = { address }
    const account = await sdk.createAccount({ solana: receiver })
    receiver.address = solanaAddress(
      'Vote111111111111111111111111111111111111111',
    )
    expect(account.getAddress('solana')).toBe(address)
    expect(account.config.solana.address).toBe(address)
  })

  test.each([
    null,
    { owner: [] },
    { address: 'invalid' },
    { address: '11111111111111111111111111111111', owner: undefined },
    { owner: { type: 'ecdsa', account: undefined } },
  ])('rejects a malformed or ambiguous entry: %j', async (solana) => {
    await expect(sdk.createAccount({ solana } as never)).rejects.toThrow(
      InvalidAccountConfigError,
    )
  })

  test('only the state address reopens an owner-derived Swig', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 1 }),
        fc.boolean(),
        async (seed, passkey) => {
          const privateKey = toHex(seed, { size: 32 })
          const owner: SolanaOwner = passkey
            ? {
                type: 'passkey',
                account: signingPasskey({ privateKey }).account,
              }
            : { type: 'ecdsa', account: privateKeyToAccount(privateKey) }
          const account = await sdk.createAccount({ solana: { owner } })
          const wallet = account.getAddress('solana')
          const swig = account.config.solana.swig
          expect(swig).toBeDefined()
          const reopened = await sdk.createAccount({ solana: { owner, swig } })
          expect(reopened.getAddress('solana')).toBe(wallet)
          await expect(
            sdk.createAccount({ solana: { owner, swig: wallet } }),
          ).rejects.toThrow(InvalidAccountConfigError)
        },
      ),
    )
  })

  test('an explicit state address cannot bypass owner key validation', async () => {
    const swig = solanaAddress('7vQDpvZtkebG86pDVWMfWqPt5d463gFFXW9VcLRQsLoq')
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
    ] as const) {
      await expect(
        sdk.createAccount({ solana: { owner, swig } }),
      ).rejects.toThrow(InvalidAccountConfigError)
    }
  })
})
