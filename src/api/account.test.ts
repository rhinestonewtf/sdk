import type { Hex } from 'viem'
import { privateKeyToAccount, publicKeyToAddress } from 'viem/accounts'
import { mainnet } from 'viem/chains'
import { describe, expect, test, vi } from 'vitest'
import { signingPasskey } from '../../test/utils/passkeys'
import { asSwigNamespace, locateSwig } from '../accounts/solana/address'
import { solanaAddress } from '../chains/non-evm'
import type { LegacyAccountConfig } from '../config/legacy'
import { resolveSdkConfig } from '../config/resolve'
import {
  AccountVmNotConfiguredError,
  InvalidAccountConfigError,
  ManagedSolanaAccountNotSupportedError,
} from '../errors/capability'
import { SignerNotSupportedError } from '../errors/execution'
import type { EvmAccountConfig } from '../evm/index'
import { RhinestoneSDK } from '../index'
import { ecdsaSignerId } from '../modules/validators/signer-id'
import type { Erc1271Signer } from '../signing/erc1271'
import { createAccountFacade } from './account'
import type { CoreComposition } from './compose-types'

const DEV_ORCHESTRATOR_URL = 'https://dev.v1.orchestrator.rhinestone.dev'
const PROD_ORCHESTRATOR_URL = 'https://v1.orchestrator.rhinestone.dev'
const owner = privateKeyToAccount(`0x${'02'.repeat(32)}`)
const guardian = privateKeyToAccount(`0x${'03'.repeat(32)}`)
// Private key 1, whose public key is the secp256k1 generator.
const generatorOwner = privateKeyToAccount(`0x${'00'.repeat(31)}01`)
const P256_GENERATOR =
  '0x046b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c2964fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5' as const
// The generator with y's low bit flipped: off P-256, though compressing it
// gives -G, a valid point.
const P256_GENERATOR_WRONG_Y = `${P256_GENERATOR.slice(0, -2)}f4` as Hex
const OFF_CURVE_K1 = `0x04${'11'.repeat(64)}` as const
// source: swig-wallet interface/tests/data/reservation-v1.json (c64127837995),
// the Swig program's own vectors: each generator as the owner, account index 0.
const SWIG_RESERVATIONS = {
  k1: {
    reservation:
      '0x010d0ce942e1e7c506e218df0d7df1c52fafdc3529e48d674d1db24c75b54cccbe000000000000000000000000000000000000000000000000000000000000000003000279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798',
    swig: '7vQDpvZtkebG86pDVWMfWqPt5d463gFFXW9VcLRQsLoq',
    wallet: '4vzcpxuuBUovaEWG9ADk5zMhYAtYPfuMFj3f4G3SjMYs',
  },
  r1: {
    reservation:
      '0x010d0ce942e1e7c506e218df0d7df1c52fafdc3529e48d674d1db24c75b54cccbe00000000000000000000000000000000000000000000000000000000000000000500036b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296',
    swig: 'F5DJQ8TKFBvmjQ8wkH4H4DxRrYJgcGDhTLTWCbZApJyx',
    wallet: '2E4ar4rbgHH5QyqMEEJvMWHp2Qp1emH9xuvFgN8gk753',
  },
} as const
const managedSwigLocation = locateSwig(asSwigNamespace('dev-v1'), owner.address)
const managedSwig = managedSwigLocation.swig
describe('account instance surface', () => {
  test('exposes sendUserOperation and no sendTransaction convenience method', async () => {
    const sdk = new RhinestoneSDK({
      auth: { mode: 'apiKey' as const, apiKey: 'offline' },
    })
    const account = await sdk.createAccount({
      evm: {
        owners: {
          type: 'ecdsa',
          accounts: [owner],
        },
      },
    })

    expect(Reflect.has(account, 'sendUserOperation')).toBe(true)
    expect(Reflect.has(account, 'sendTransaction')).toBe(false)
  })

  test('rejects guardians on the ERC-1271 path', async () => {
    const sdk = new RhinestoneSDK({
      auth: { mode: 'apiKey' as const, apiKey: 'offline' },
    })
    const account = await sdk.createAccount({
      evm: {
        owners: { type: 'ecdsa', accounts: [owner] },
        recovery: { guardians: [guardian] },
      },
    })
    const signers = { type: 'guardians' as const, guardians: [guardian] }

    // The social recovery validator only validates UserOperations, so these
    // must fail before any network call rather than produce a dead signature.
    await expect(
      account.signMessage('hello', mainnet, signers),
    ).rejects.toThrow(SignerNotSupportedError)
  })
})

describe('managed Solana account construction', () => {
  test('derives a stable development wallet offline beside the managed EVM account', async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    try {
      const sdk = new RhinestoneSDK({
        auth: { mode: 'apiKey' as const, apiKey: 'offline' },
        endpointUrl: DEV_ORCHESTRATOR_URL,
        useDevContracts: true,
      })
      const config = {
        evm: { owners: { type: 'ecdsa' as const, accounts: [owner] } },
        solana: {
          owner: { type: 'ecdsa' as const, account: owner },
          swig: managedSwig,
        },
      }
      const first = await sdk.createAccount(config)
      const second = await sdk.createAccount(config)

      expect(first.getAddress('solana')).toBe(second.getAddress('solana'))
      expect(() => solanaAddress(first.getAddress('solana'))).not.toThrow()
      expect(first.getAddress('evm')).toMatch(/^0x[0-9a-fA-F]{40}$/u)
      expect(fetch).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  test('accepts a passkey owner on the same Swig and refuses malformed ones', async () => {
    const sdk = new RhinestoneSDK({
      auth: { mode: 'apiKey' as const, apiKey: 'offline' },
      endpointUrl: DEV_ORCHESTRATOR_URL,
      useDevContracts: true,
    })
    const evm = { owners: { type: 'ecdsa' as const, accounts: [owner] } }
    const { account: passkey } = signingPasskey()
    const passkeyOwned = await sdk.createAccount({
      evm,
      solana: {
        owner: { type: 'passkey', account: passkey },
        swig: managedSwig,
      },
    })
    const ecdsaOwned = await sdk.createAccount({
      evm,
      solana: { owner: { type: 'ecdsa', account: owner }, swig: managedSwig },
    })

    expect(passkeyOwned.config.solana).toEqual({
      owner: { type: 'passkey', account: passkey },
      swig: managedSwig,
    })
    // The explicit Swig stays fixed regardless of which credential owns it.
    expect(passkeyOwned.getAddress('solana')).toBe(
      ecdsaOwned.getAddress('solana'),
    )
    for (const candidate of [
      { type: 'passkey', account: owner },
      { type: 'passkey', account: { ...passkey, type: 'local' } },
      { type: 'passkey', account: { ...passkey, id: '' } },
      { type: 'passkey', account: { ...passkey, publicKey: '0x04' } },
      {
        type: 'passkey',
        account: { ...passkey, publicKey: `0x${'11'.repeat(63)}` },
      },
      { type: 'ecdsa', account: passkey },
    ]) {
      await expect(
        sdk.createAccount({ evm, solana: { owner: candidate } } as never),
      ).rejects.toThrow(ManagedSolanaAccountNotSupportedError)
    }
  })

  test.each([
    ['development on the dev endpoint', DEV_ORCHESTRATOR_URL, true],
    ['development on the dev endpoint/', `${DEV_ORCHESTRATOR_URL}/`, true],
    ['production on the default endpoint', undefined, false],
    ['production on the prod endpoint/', `${PROD_ORCHESTRATOR_URL}/`, false],
  ])('accepts %s', async (_name, endpointUrl, useDevContracts) => {
    const account = await new RhinestoneSDK({
      auth: { mode: 'apiKey' as const, apiKey: 'offline' },
      ...(endpointUrl ? { endpointUrl } : {}),
      useDevContracts,
    }).createAccount({
      evm: { owners: { type: 'ecdsa', accounts: [owner] } },
      solana: {
        owner: { type: 'ecdsa', account: owner },
        swig: managedSwig,
      },
    })
    expect(account.getAddress('solana')).toBe(managedSwigLocation.wallet)
  })

  test.each([
    ['development on the prod endpoint', PROD_ORCHESTRATOR_URL, true],
    ['development on the default endpoint', undefined, true],
    ['production on the dev endpoint', DEV_ORCHESTRATOR_URL, false],
    ['development on a custom endpoint', 'https://orchestrator.example', true],
    ['production on a custom endpoint', 'https://orchestrator.example', false],
  ])('refuses %s', async (_name, endpointUrl, useDevContracts) => {
    const sdk = new RhinestoneSDK({
      auth: { mode: 'apiKey' as const, apiKey: 'offline' },
      ...(endpointUrl ? { endpointUrl } : {}),
      useDevContracts,
    })
    for (const config of [
      {
        evm: { owners: { type: 'ecdsa' as const, accounts: [owner] } },
        solana: {
          owner: { type: 'ecdsa' as const, account: owner },
          swig: managedSwig,
        },
      },
      {
        solana: {
          owner: { type: 'ecdsa' as const, account: owner },
          swig: managedSwig,
        },
      },
    ]) {
      const refusal = sdk.createAccount(config)
      await expect(refusal).rejects.toBeInstanceOf(
        ManagedSolanaAccountNotSupportedError,
      )
      await expect(refusal).rejects.toThrow(
        /v1\.orchestrator\.rhinestone\.dev.*dev\.v1\.orchestrator\.rhinestone\.dev/,
      )
    }
  })

  test('rejects widened unsupported owners', async () => {
    await expect(
      new RhinestoneSDK({
        auth: { mode: 'apiKey' as const, apiKey: 'offline' },
        useDevContracts: true,
      }).createAccount({
        evm: { owners: { type: 'ecdsa', accounts: [owner] } },
        solana: { owner: { type: 'passkey', account: {} }, nonce: 1n },
      } as never),
    ).rejects.toThrow(/unknown managed Solana field `nonce`/)
  })

  describe('with no `swig`, on the Swig derived from the owner', () => {
    const devSdk = () =>
      new RhinestoneSDK({
        auth: { mode: 'apiKey' as const, apiKey: 'offline' },
        endpointUrl: DEV_ORCHESTRATOR_URL,
        useDevContracts: true,
      })

    test.each([
      ['standing alone', {}],
      [
        'beside a managed EVM account',
        { evm: { owners: { type: 'ecdsa' as const, accounts: [owner] } } },
      ],
    ])('derives the ECDSA owner reservation %s', async (_label, evm) => {
      const account = await devSdk().createAccount({
        ...evm,
        solana: { owner: { type: 'ecdsa', account: generatorOwner } },
      })

      expect(account.getAddress('solana')).toBe(SWIG_RESERVATIONS.k1.wallet)
      expect(account.config.solana).toMatchObject({
        swig: SWIG_RESERVATIONS.k1.swig,
      })
    })

    test.each([
      ['uncompressed', P256_GENERATOR],
      ['raw', `0x${P256_GENERATOR.slice(4)}`],
      ['compressed', `0x03${P256_GENERATOR.slice(4, 68)}`],
    ] as const)(
      'derives the same reservation for a %s P-256 key',
      async (_format, publicKey) => {
        const passkey = { ...signingPasskey().account, publicKey }
        const account = await devSdk().createAccount({
          solana: { owner: { type: 'passkey', account: passkey } },
        })

        expect(account.getAddress('solana')).toBe(SWIG_RESERVATIONS.r1.wallet)
        expect(account.config.solana).toMatchObject({
          swig: SWIG_RESERVATIONS.r1.swig,
        })
      },
    )

    test.each([
      [
        'an ECDSA owner exposing no public key',
        { type: 'ecdsa', account: { address: owner.address } },
        /carries no uncompressed/,
      ],
      [
        'an ECDSA owner whose public key is no point on secp256k1',
        {
          type: 'ecdsa',
          account: {
            address: publicKeyToAddress(OFF_CURVE_K1),
            publicKey: OFF_CURVE_K1,
          },
        },
        /not a point on its curve/,
      ],
      [
        "an ECDSA owner carrying another key's public key",
        {
          type: 'ecdsa',
          account: { ...owner, publicKey: generatorOwner.publicKey },
        },
        /does not belong to its `address`/,
      ],
      [
        'a passkey whose key is no point on P-256',
        {
          type: 'passkey',
          account: {
            ...signingPasskey().account,
            // x = 1: x³ - 3x + b is not a square mod p, so no y exists.
            publicKey: `0x02${'00'.repeat(31)}01`,
          },
        },
        /not a point on P-256/,
      ],
      [
        'a passkey whose y is not on P-256',
        {
          type: 'passkey',
          account: {
            ...signingPasskey().account,
            publicKey: P256_GENERATOR_WRONG_Y,
          },
        },
        /not a point on P-256/,
      ],
    ])('refuses %s', async (_label, solanaOwner, message) => {
      const refusal = devSdk().createAccount({
        solana: { owner: solanaOwner },
      } as never)
      await expect(refusal).rejects.toBeInstanceOf(InvalidAccountConfigError)
      await expect(refusal).rejects.toThrow(message)
    })
  })

  describe('standing alone on the Swig it names', () => {
    // Any existing Swig state account will do; its wallet PDA is derived.
    const location = locateSwig(asSwigNamespace('dev-v1'), guardian.address)
    const swig = location.swig
    const ecdsaOwner = { type: 'ecdsa' as const, account: owner }
    const devSdk = () =>
      new RhinestoneSDK({
        auth: { mode: 'apiKey' as const, apiKey: 'offline' },
        endpointUrl: DEV_ORCHESTRATOR_URL,
        useDevContracts: true,
      })
    const prodSdk = () =>
      new RhinestoneSDK({
        auth: { mode: 'apiKey' as const, apiKey: 'offline' },
      })

    test('is addressed by its wallet offline', async () => {
      const fetch = vi.fn()
      vi.stubGlobal('fetch', fetch)
      try {
        const account = await devSdk().createAccount({
          solana: { owner: ecdsaOwner, swig },
        })

        expect(account.getAddress('solana')).toBe(location.wallet)
        expect(() =>
          (account as never as { getAddress(vm: string): string }).getAddress(
            'evm',
          ),
        ).toThrow(AccountVmNotConfiguredError)
        for (const evmOnly of ['isDeployed', 'signMessage', 'getPortfolio']) {
          expect(evmOnly in account).toBe(false)
        }
        expect(account.config.solana).toEqual({ owner: ecdsaOwner, swig })
        expect(fetch).not.toHaveBeenCalled()
      } finally {
        vi.unstubAllGlobals()
      }
    })

    test.each([
      ['a non-address string', 'swig'],
      ['an object', { swigAccount: swig }],
      ['an EVM address', owner.address],
    ])('refuses %s as the Swig state account', async (_name, malformed) => {
      await expect(
        devSdk().createAccount({
          solana: { owner: ecdsaOwner, swig: malformed },
        } as never),
      ).rejects.toThrow(/Swig state account address/)
    })

    test('names its Swig for an ECDSA owner exposing no public key', async () => {
      const account = await devSdk().createAccount({
        solana: {
          owner: {
            type: 'ecdsa',
            account: { address: owner.address, type: 'json-rpc' },
          },
          swig,
        },
      })

      expect(account.getAddress('solana')).toBe(location.wallet)
    })

    test('takes the state account of the Swig derived from the owner', async () => {
      const derived = await devSdk().createAccount({
        solana: { owner: ecdsaOwner },
      })
      const named = await devSdk().createAccount({
        solana: { owner: ecdsaOwner, swig: derived.config.solana.swig },
      })

      expect(named.getAddress('solana')).toBe(derived.getAddress('solana'))
    })

    test('refuses the wallet of the Swig derived from the owner', async () => {
      const derived = await devSdk().createAccount({
        solana: { owner: ecdsaOwner },
      })
      const refusal = devSdk().createAccount({
        solana: { owner: ecdsaOwner, swig: derived.getAddress('solana') },
      })
      await expect(refusal).rejects.toBeInstanceOf(InvalidAccountConfigError)
      await expect(refusal).rejects.toThrow(
        '`solana.swig` is the wallet of the Swig derived from the owner: omit `swig` to use that Swig.',
      )
    })

    test('refuses the wallet of the Swig the managed EVM account pairs with', async () => {
      const evm = { owners: { type: 'ecdsa' as const, accounts: [owner] } }
      const managed = await devSdk().createAccount({ evm })
      const paired = locateSwig(
        asSwigNamespace('dev-v1'),
        managed.getAddress('evm'),
      )
      const refusal = devSdk().createAccount({
        evm,
        solana: { owner: ecdsaOwner, swig: paired.wallet },
      })
      await expect(refusal).rejects.toBeInstanceOf(InvalidAccountConfigError)
      await expect(refusal).rejects.toThrow(
        `the wallet of the Swig paired with ${managed.getAddress('evm')} in development: configure its state account, ${paired.swig}, instead`,
      )
    })

    test.each([
      ['development', 'production', 'prod-v1'],
      ['production', 'development', 'dev-v1'],
    ] as const)(
      'refuses, in %s, the wallet of the Swig the managed smart account pairs with in %s',
      async (createdIn, pairedIn, namespace) => {
        const sdks = { development: devSdk, production: prodSdk }
        const evm = { owners: { type: 'ecdsa' as const, accounts: [owner] } }
        const here = await sdks[createdIn]().createAccount({ evm })
        const there = await sdks[pairedIn]().createAccount({ evm })
        expect(there.getAddress('evm')).not.toBe(here.getAddress('evm'))
        const paired = locateSwig(
          asSwigNamespace(namespace),
          there.getAddress('evm'),
        )
        const refusal = sdks[createdIn]().createAccount({
          evm,
          solana: { owner: ecdsaOwner, swig: paired.wallet },
        })
        await expect(refusal).rejects.toBeInstanceOf(InvalidAccountConfigError)
        await expect(refusal).rejects.toThrow(
          `the wallet of the Swig paired with ${there.getAddress('evm')} in ${pairedIn}: configure its state account, ${paired.swig}, instead`,
        )
      },
    )

    test('refuses the production wallet of the Swig an EOA account pairs with', async () => {
      const paired = locateSwig(asSwigNamespace('prod-v1'), guardian.address)
      const refusal = devSdk().createAccount({
        evm: { account: { type: 'eoa' }, eoa: guardian },
        solana: { owner: ecdsaOwner, swig: paired.wallet },
      })
      await expect(refusal).rejects.toBeInstanceOf(InvalidAccountConfigError)
      await expect(refusal).rejects.toThrow(
        `paired with ${guardian.address} in production: configure its state account, ${paired.swig}, instead`,
      )
    })

    test.each([
      ['development', 'dev-v1'],
      ['production', 'prod-v1'],
    ])(
      'accepts the paired Swig state account but rejects its wallet in %s',
      async (environment, namespace) => {
        const paired = locateSwig(asSwigNamespace(namespace), guardian.address)
        const create = (swig: typeof paired.swig) =>
          devSdk().createAccount({
            evm: { address: guardian.address },
            solana: { owner: ecdsaOwner, swig },
          })
        const account = await create(paired.swig)
        expect(account.getAddress('solana')).toBe(paired.wallet)
        const refusal = create(paired.wallet)
        await expect(refusal).rejects.toBeInstanceOf(InvalidAccountConfigError)
        await expect(refusal).rejects.toThrow(
          `paired with ${guardian.address} in ${environment}: configure its state account, ${paired.swig}, instead`,
        )
      },
    )

    test.each([
      ['development', 'dev-v1'],
      ['production', 'prod-v1'],
    ])(
      "refuses the wallet of the Swig the owner's address pairs with in %s",
      async (environment, namespace) => {
        const paired = locateSwig(asSwigNamespace(namespace), owner.address)
        const refusal = devSdk().createAccount({
          solana: { owner: ecdsaOwner, swig: paired.wallet },
        })
        await expect(refusal).rejects.toBeInstanceOf(InvalidAccountConfigError)
        await expect(refusal).rejects.toThrow(
          `paired with ${owner.address} in ${environment}: configure its state account, ${paired.swig}, instead`,
        )
      },
    )

    test("refuses the wallet of the Swig the owner's address pairs with beside a managed EVM account", async () => {
      const paired = locateSwig(asSwigNamespace('dev-v1'), owner.address)
      const refusal = devSdk().createAccount({
        evm: { owners: { type: 'ecdsa', accounts: [owner] } },
        solana: { owner: ecdsaOwner, swig: paired.wallet },
      })
      await expect(refusal).rejects.toBeInstanceOf(InvalidAccountConfigError)
      await expect(refusal).rejects.toThrow(
        `paired with ${owner.address} in development: configure its state account, ${paired.swig}, instead`,
      )
    })

    test('refuses the wallet of the Swig an EVM receiver pairs with for a passkey owner', async () => {
      const paired = locateSwig(asSwigNamespace('dev-v1'), guardian.address)
      const refusal = devSdk().createAccount({
        evm: { address: guardian.address },
        solana: {
          owner: { type: 'passkey', account: signingPasskey().account },
          swig: paired.wallet,
        },
      })
      await expect(refusal).rejects.toBeInstanceOf(InvalidAccountConfigError)
      await expect(refusal).rejects.toThrow(
        `paired with ${guardian.address} in development: configure its state account, ${paired.swig}, instead`,
      )
    })

    test('snapshots an EVM receiver without leaking managed capabilities through mutation', async () => {
      const evm = { address: owner.address }
      const account = await devSdk().createAccount({
        evm,
        solana: { owner: ecdsaOwner, swig },
      })
      evm.address = guardian.address

      expect(account.getAddress('evm')).toBe(owner.address)
      expect(Object.isFrozen(account.config.evm)).toBe(true)
    })

    test.each([
      ['a managed', { owners: { type: 'ecdsa', accounts: [owner] } }],
      ['a receiver', { address: owner.address }],
    ])('keeps the explicit Swig beside %s EVM entry', async (_name, evm) => {
      const account = await devSdk().createAccount({
        evm,
        solana: { owner: ecdsaOwner, swig },
      } as never)

      const getAddress = (
        account as unknown as {
          getAddress(vm: 'evm' | 'solana'): string
        }
      ).getAddress.bind(account)
      expect(getAddress('solana')).toBe(location.wallet)
      expect(getAddress('evm')).toMatch(/^0x[0-9a-fA-F]{40}$/u)
    })
  })
})

describe('account config compatibility snapshot', () => {
  test('freezes the account config but retains nested owner and provider references', async () => {
    const sdk = new RhinestoneSDK({
      auth: { mode: 'apiKey' as const, apiKey: 'offline' },
    })
    const owners: EvmAccountConfig['owners'] = {
      type: 'ecdsa',
      accounts: [owner],
    }
    const provider: EvmAccountConfig['account'] = {
      type: 'nexus',
      version: '1.2.0',
    }
    const input: EvmAccountConfig = { account: provider, owners }
    const account = await sdk.createAccount({ evm: input })

    expect(account.config.evm.owners).toBe(owners)
    expect(account.config.evm.account).toBe(provider)
    expect(Object.isFrozen(account.config)).toBe(true)
  })

  test('rebuilds configured clients from live SDK compatibility fields', async () => {
    const requests: { url: string; headers: Headers }[] = []
    const fetch = vi.fn(
      async (input: string | URL | Request, init?: RequestInit) => {
        const url = input instanceof Request ? input.url : input.toString()
        const headers = new Headers(
          input instanceof Request ? input.headers : init?.headers,
        )
        requests.push({ url, headers })
        if (url.includes('/portfolio')) {
          return new Response(JSON.stringify({ portfolio: [] }), {
            headers: { 'Content-Type': 'application/json' },
          })
        }
        if (url.includes('/chains')) {
          return new Response(
            JSON.stringify({
              'eip155:1': {
                name: 'Ethereum',
                testnet: false,
                supportedTokens: 'all',
              },
            }),
            { headers: { 'Content-Type': 'application/json' } },
          )
        }
        const body = JSON.parse(String(init?.body)) as { id: number }
        return new Response(
          JSON.stringify({ jsonrpc: '2.0', id: body.id, result: '0x' }),
          { headers: { 'Content-Type': 'application/json' } },
        )
      },
    )
    vi.stubGlobal('fetch', fetch)
    try {
      const sdk = new RhinestoneSDK({
        auth: { mode: 'apiKey' as const, apiKey: 'offline' },
        provider: {
          type: 'custom',
          urls: { 1: 'https://provider-one.test' },
        },
      })
      const account = await sdk.createAccount({
        evm: { owners: { type: 'ecdsa', accounts: [owner] } },
      })
      const live = account.config.evm as LegacyAccountConfig<unknown>

      await account.isDeployed(mainnet)
      live.provider = {
        type: 'custom',
        urls: { 1: 'https://provider-two.test' },
      }
      await account.isDeployed(mainnet)

      live.endpointUrl = 'https://orchestrator-two.test/base'
      live.headers = { 'x-live-config': 'true' }
      await account.getPortfolio()

      expect(requests.map(({ url }) => url)).toEqual(
        expect.arrayContaining([
          'https://provider-one.test/',
          'https://provider-two.test/',
        ]),
      )
      const orchestratorRequest = requests.find(({ url }) =>
        url.startsWith('https://orchestrator-two.test/base/accounts/'),
      )
      expect(orchestratorRequest?.headers.get('x-live-config')).toBe('true')
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('account boundary adapters', () => {
  test('forwards signer selections', async () => {
    const sdk = resolveSdkConfig({
      auth: { mode: 'apiKey' as const, apiKey: 'offline' },
    })
    const compatibilityConfig: LegacyAccountConfig<unknown> = {
      owners: { type: 'ecdsa', accounts: [owner] },
    }
    const signMessage = vi.fn(
      async (_context: unknown, _input: { signers?: Erc1271Signer }) => ({
        signature: '0x12' as const,
        transcript: {
          planKind: 'account-message' as const,
          payloadId: '0x' as const,
          stages: [],
        },
      }),
    )
    const signTypedData = vi.fn(
      async (_context: unknown, _input: { signers?: Erc1271Signer }) => ({
        signature: '0x34' as const,
        transcript: {
          planKind: 'account-typed-data' as const,
          payloadId: '0x' as const,
          stages: [],
        },
      }),
    )
    const prepareUserOperation = vi.fn(async (_context, input) => ({
      input,
      operation: {} as never,
      hash: `0x${'66'.repeat(32)}` as const,
      signing: {} as never,
    }))
    const sendUserOperation = vi.fn(async (_context, input) => ({
      type: 'userop' as const,
      chain: input.chain,
      hash: `0x${'77'.repeat(32)}` as const,
    }))
    const workflows = {
      signMessage,
      signTypedData,
      prepareUserOperation,
      sendUserOperation,
    }
    const facade = createAccountFacade(
      compatibilityConfig,
      { evm: compatibilityConfig as EvmAccountConfig },
      {
        config: sdk,
        project: {} as never,
        createAccount: (context) => ({
          context,
          workflows: workflows as never,
        }),
      } satisfies CoreComposition<LegacyAccountConfig<unknown>>,
    )
    const selected = privateKeyToAccount(`0x${'03'.repeat(32)}`)
    const signers = {
      type: 'owner' as const,
      kind: 'ecdsa' as const,
      accounts: [selected],
    }
    const typedData = {
      kind: 'eip712',
      domain: { chainId: 1 },
      types: { Test: [{ name: 'value', type: 'uint256' }] },
      primaryType: 'Test',
      message: { value: 1n },
    } as const

    await facade.signMessage('hello', mainnet, signers)
    await facade.signTypedData(typedData, mainnet, signers)

    for (const call of [
      signMessage.mock.calls[0]?.[1],
      signTypedData.mock.calls[0]?.[1],
    ]) {
      expect(call?.signers).toMatchObject({
        kind: 'owner',
        signerIds: [`ecdsa:${selected.address.toLowerCase()}`],
      })
    }

    const userOperation = {
      chain: mainnet,
      calls: [],
      signers,
    }
    await facade.prepareUserOperation(userOperation)
    await facade.sendUserOperation(userOperation)
    for (const call of [
      prepareUserOperation.mock.calls[0]?.[1],
      sendUserOperation.mock.calls[0]?.[1],
    ]) {
      expect(call?.signers).toMatchObject({
        kind: 'owner',
        signerIds: [`ecdsa:${selected.address.toLowerCase()}`],
      })
    }
    await expect(
      facade.prepareUserOperation({
        chain: mainnet,
        calls: [],
        signers: {
          type: 'session',
          session: { chain: mainnet } as never,
        },
      }),
    ).rejects.toThrow('No account found')
  })

  test('rebuilds UserOperations from current public data and live owners', async () => {
    const sdk = resolveSdkConfig({
      auth: { mode: 'apiKey' as const, apiKey: 'offline' },
    })
    const compatibilityConfig: LegacyAccountConfig<unknown> = {
      owners: { type: 'ecdsa', accounts: [owner] },
    }
    const replacementOwner = privateKeyToAccount(`0x${'03'.repeat(32)}`)
    const initialHash = `0x${'44'.repeat(32)}` as const
    const rebuiltHash = `0x${'55'.repeat(32)}` as const
    const submittedHash = `0x${'66'.repeat(32)}` as const
    const signedValue = `0x${'77'.repeat(64)}1b` as const
    const replacementSignature = `0x${'88'.repeat(64)}1b` as const
    const operation = {
      sender: owner.address,
      nonce: 0n,
      callData: '0x' as const,
      callGasLimit: 1n,
      verificationGasLimit: 2n,
      preVerificationGas: 3n,
      maxFeePerGas: 4n,
      maxPriorityFeePerGas: 5n,
      signature: '0x' as const,
    }
    const prepareUserOperation = vi.fn(async (_context, input) => ({
      input,
      operation,
      hash: initialHash,
      signing: {} as never,
    }))
    const reconstructPreparedUserOperation = vi.fn(
      async (invocationContext, input) => {
        expect(invocationContext.account.owners).toMatchObject({
          owners: [{ signerId: ecdsaSignerId(replacementOwner) }],
        })
        return {
          input: { chain: input.chain, calls: [] },
          operation: input.operation,
          hash: rebuiltHash,
          signing: { owner: ecdsaSignerId(replacementOwner) } as never,
        }
      },
    )
    const signUserOperation = vi.fn(async (_context, prepared) => ({
      prepared,
      operation: { ...prepared.operation, signature: signedValue },
      signature: signedValue,
      transcript: {
        planKind: 'user-operation' as const,
        payloadId: prepared.hash,
        stages: [],
      },
    }))
    const reconstructSignedUserOperation = vi.fn(async (_context, input) => ({
      prepared: {
        input: { chain: input.chain, calls: [] },
        operation: input.operation,
        hash: rebuiltHash,
        signing: {} as never,
      },
      operation: input.operation,
      signature: input.signature,
      transcript: {
        planKind: 'user-operation' as const,
        payloadId: rebuiltHash,
        stages: [],
      },
    }))
    const submitUserOperation = vi.fn(async (_context, signed) => ({
      type: 'userop' as const,
      chain: signed.prepared.input.chain,
      hash: submittedHash,
    }))
    const facade = createAccountFacade(
      compatibilityConfig,
      { evm: compatibilityConfig as EvmAccountConfig },
      {
        config: sdk,
        project: {} as never,
        createAccount: (context) => ({
          context,
          workflows: {
            prepareUserOperation,
            reconstructPreparedUserOperation,
            signUserOperation,
            reconstructSignedUserOperation,
            submitUserOperation,
          } as never,
        }),
      },
    )
    const prepared = await facade.prepareUserOperation({
      chain: mainnet,
      calls: [],
    })

    prepared.userOperation.callGasLimit = 99n
    compatibilityConfig.owners = {
      type: 'ecdsa',
      accounts: [replacementOwner],
    }
    const signed = await facade.signUserOperation(prepared)

    expect(reconstructPreparedUserOperation).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        operation: expect.objectContaining({ callGasLimit: 99n }),
      }),
    )
    expect(signUserOperation.mock.calls[0]?.[1]).toMatchObject({
      hash: rebuiltHash,
      signing: { owner: ecdsaSignerId(replacementOwner) },
    })
    expect(signed.hash).toBe(initialHash)
    expect(signed.userOperation.signature).toBe('0x')

    signed.userOperation.callGasLimit = 100n
    signed.signature = replacementSignature
    await facade.submitUserOperation(signed)

    expect(reconstructSignedUserOperation).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        operation: expect.objectContaining({ callGasLimit: 100n }),
        signature: replacementSignature,
      }),
    )
    expect(submitUserOperation).toHaveBeenCalledOnce()
  })
})
