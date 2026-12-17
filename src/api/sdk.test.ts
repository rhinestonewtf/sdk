import { privateKeyToAccount } from 'viem/accounts'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { OwnersFieldRequiredError } from '../accounts/error'
import { solanaAddress } from '../chains/non-evm'
import {
  AccountVmNotConfiguredError,
  InvalidAccountConfigError,
} from '../errors/capability'
import { RhinestoneSDK } from './sdk'

const owner = privateKeyToAccount(`0x${'11'.repeat(32)}`)
const receiver = solanaAddress('11111111111111111111111111111111')

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('RhinestoneSDK', () => {
  test('rejects missing owners asynchronously during account creation', async () => {
    const result = new RhinestoneSDK({
      auth: { mode: 'apiKey' as const, apiKey: 'offline' },
    }).createAccount({
      evm: { account: { type: 'safe' } },
    })

    expect(result).toBeInstanceOf(Promise)
    await expect(result).rejects.toThrowError(OwnersFieldRequiredError)
  })

  test('creates address-only receivers without management capabilities', async () => {
    const account = await new RhinestoneSDK({
      auth: { mode: 'apiKey' as const, apiKey: 'offline' },
    }).createAccount({ solana: { address: receiver } })

    expect(account.getAddress('solana')).toBe(receiver)
    expect('prepareExecution' in account).toBe(false)
    expect(Object.isFrozen(account.config)).toBe(true)
    expect(Reflect.deleteProperty(account.config, 'solana')).toBe(false)
    expect(Reflect.set(account.config, 'solana', { address: receiver })).toBe(
      false,
    )
    expect(() =>
      (account as never as { getAddress(vm: string): string }).getAddress(
        'evm',
      ),
    ).toThrow(AccountVmNotConfiguredError)
  })

  test('preserves EVM identity when a Solana receiver is added', async () => {
    const sdk = new RhinestoneSDK({
      auth: { mode: 'apiKey' as const, apiKey: 'offline' },
    })
    const evm = { account: { type: 'eoa' as const }, eoa: owner }
    const evmOnly = await sdk.createAccount({ evm })
    const solana = { address: receiver }
    const combined = await sdk.createAccount({ evm, solana })
    solana.address = solanaAddress(
      '7vQDpvZtkebG86pDVWMfWqPt5d463gFFXW9VcLRQsLoq',
    )

    expect(combined.getAddress('evm')).toBe(evmOnly.getAddress('evm'))
    expect(combined.getAddress('solana')).toBe(receiver)
    expect(combined.config.solana.address).toBe(receiver)
  })

  test('derives the same Swig across environments and EVM configurations', async () => {
    const auth = { mode: 'apiKey' as const, apiKey: 'offline' }
    const solana = { owner: { type: 'ecdsa' as const, account: owner } }
    const standalone = await new RhinestoneSDK({ auth }).createAccount({
      solana,
    })
    const combined = await new RhinestoneSDK({
      auth,
      useDevContracts: true,
    }).createAccount({
      evm: { account: { type: 'eoa' }, eoa: owner },
      solana,
    })
    expect(standalone.getAddress('solana')).toBe(combined.getAddress('solana'))
    expect(standalone.config.solana.swig).toBe(combined.config.solana.swig)
    expect('prepareExecution' in standalone).toBe(false)
    expect('prepareExecution' in combined).toBe(true)
  })

  test.each([
    {},
    { owners: { type: 'ecdsa', accounts: [owner] } },
    { solana: { address: 'not-base58' } },
    {
      evm: {
        address: owner.address,
        owners: { type: 'ecdsa', accounts: [owner] },
      },
    },
  ])('rejects malformed dynamic account input', async (config) => {
    await expect(
      new RhinestoneSDK({
        auth: { mode: 'apiKey' as const, apiKey: 'offline' },
      }).createAccount(config as never),
    ).rejects.toThrow(InvalidAccountConfigError)
  })
})
