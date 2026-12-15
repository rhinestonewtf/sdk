import fc from 'fast-check'
import {
  type Address,
  type Hex,
  hashTypedData,
  hexToBytes,
  recoverTypedDataAddress,
  slice,
  toHex,
} from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { base } from 'viem/chains'
import { describe, expect, test, vi } from 'vitest'
import { signingPasskey } from '../../../test/utils/passkeys'
import type { AccountRuntime } from '../../accounts/adapter'
import { signRuntimeTypedData } from '../../api/direct-signing'
import { toEvmChainReference } from '../../chains/caip2'
import type { EvmChainReference } from '../../chains/types'
import { createStaticAccountRuntime } from '../../config/account-runtime'
import type { AccountConstructionInput } from '../../config/input'
import { resolveConfig } from '../../config/resolve'
import { UnsupportedAccountCapabilityError } from '../../errors/capability'
import {
  CallValueNotSupportedError,
  InvalidOperationExpiryError,
} from '../../errors/execution'
import {
  encodeIntentExecutorCall,
  INTENT_EXECUTOR_ADDRESS,
  INTENT_EXECUTOR_ADDRESS_DEV,
  SIGNED_EXPIRY_CHAINS,
} from '../../modules/intent-executor'
import {
  ecdsaSignerId,
  webauthnSignerId,
} from '../../modules/validators/signer-id'
import { toSession } from '../../modules/validators/smart-sessions/resolve'
import type { SessionEnableData } from '../../modules/validators/smart-sessions/types'
import { createSignerInvocationPort } from '../../signing/signers/registry'
import type { ExternalSignerRegistry } from '../../signing/signers/types'
import {
  createIntentId,
  type IntentExecutorOperationContext,
  type IntentExecutorOperationInput,
  prepareIntentExecutorOperation,
  signIntentExecutorOperation,
} from './executor-operation'

const owner = privateKeyToAccount(`0x${'a1'.repeat(32)}`)
const sessionOwner = privateKeyToAccount(`0x${'b2'.repeat(32)}`)
const delegated = privateKeyToAccount(`0x${'c3'.repeat(32)}`)
const baseWithSignedExpiry = toEvmChainReference(8453)
const roninWithoutSignedExpiry = toEvmChainReference(2020)
const nowMs = 1_800_000_000_500
const now = 1_800_000_000
const call = {
  target: '0x000000000000000000000000000000000000bEEF',
  value: 0n,
  data: '0x12345678',
} as const
const enableData: SessionEnableData = {
  userSignature: `0x${'22'.repeat(65)}`,
  hashesAndChainIds: [],
  sessionToEnableIndex: 0,
}

function runtime(
  account: AccountConstructionInput,
  chain: EvmChainReference = baseWithSignedExpiry,
  environment: 'production' | 'development' = 'production',
): AccountRuntime {
  const resolved = resolveConfig(
    {
      auth: { mode: 'apiKey', apiKey: 'test' },
      useDevContracts: environment === 'development',
    },
    account,
  ).account
  return createStaticAccountRuntime(resolved, chain, true)
}

const nexus = (): AccountRuntime =>
  runtime({
    account: { type: 'nexus' },
    owners: { type: 'ecdsa', accounts: [owner] },
  })

function context(
  account: AccountRuntime,
  options: {
    readonly signers?: ExternalSignerRegistry
    readonly sessionEnabled?: boolean
  } = {},
): IntentExecutorOperationContext {
  return {
    account: { forChain: vi.fn(async () => account) },
    signerInvoker: createSignerInvocationPort({
      signers: options.signers ?? {
        [ecdsaSignerId(owner)]: { kind: 'ecdsa', account: owner },
        [ecdsaSignerId(sessionOwner)]: {
          kind: 'ecdsa',
          account: sessionOwner,
        },
      },
    }),
    checkpoints: {
      read: async (checkpoint) => [
        {
          kind: 'session-enabled',
          id: checkpoint.id,
          enabled: options.sessionEnabled ?? true,
        },
      ],
    },
    clock: { now: () => nowMs },
    randomBytes: (size) => new Uint8Array(size).fill(0xab),
  }
}

function sessionInput(
  grant: { readonly enableData?: SessionEnableData } = {},
): IntentExecutorOperationInput {
  return {
    chain: baseWithSignedExpiry,
    calls: [call],
    signers: {
      kind: 'smart-session',
      byChain: {
        [baseWithSignedExpiry.id]: {
          session: toSession({
            chain: base,
            owners: { type: 'ecdsa', accounts: [sessionOwner] },
          }),
          ...grant,
        },
      },
    },
  }
}

const ecdsaInsideNexusEnvelope = (signature: Hex) => slice(signature, 20)

describe('prepareIntentExecutorOperation', () => {
  test('signed-expiry chains equal orchestrator IE_EXPIRY_CHAINS in infra argocd/apps/orchestrator/values-{prod,dev}.yaml @ 08692c0bd', () => {
    expect(SIGNED_EXPIRY_CHAINS).toEqual({
      production: [
        84532, 421614, 11155420, 11155111, 9746, 9745, 1, 8453, 42161, 10, 137,
        56, 43114, 100, 130, 57073, 1868, 146, 480, 999, 143, 747474, 5042,
        4663, 196, 204,
      ],
      development: [84532, 421614, 11155420, 11155111, 9746, 9745],
    })
  })

  test('signs SingleChainOpsExp expiring at now + 120s (orchestrator DEFAULT_FILL_EXPIRATION_PERIOD) on a signed-expiry chain', async () => {
    const account = nexus()
    const prepared = await prepareIntentExecutorOperation(context(account), {
      chain: baseWithSignedExpiry,
      calls: [call],
    })

    expect(prepared.typedData.primaryType).toBe('SingleChainOpsExp')
    expect(prepared.operation).toEqual({
      chainId: 8453,
      intentExecutor: INTENT_EXECUTOR_ADDRESS,
      account: account.identity.address,
      nonce: prepared.intentId,
      signatureMode: 1,
      calls: [call],
      expires: BigInt(now + 120),
    })
    expect(prepared.typedData.domain).toEqual({
      name: 'IntentExecutor',
      version: 'v0.0.1',
      chainId: 8453,
      verifyingContract: INTENT_EXECUTOR_ADDRESS,
    })
  })

  test('signs the expiry the caller sets', async () => {
    const prepared = await prepareIntentExecutorOperation(context(nexus()), {
      chain: baseWithSignedExpiry,
      calls: [call],
      expires: now + 3600,
    })
    expect(prepared.operation.expires).toBe(BigInt(now + 3600))
    expect(prepared.typedData.message).toMatchObject({
      expires: BigInt(now + 3600),
    })
  })

  test('signs SingleChainOps without expiry on a chain outside the signed-expiry list', async () => {
    const prepared = await prepareIntentExecutorOperation(
      context(
        runtime(
          { owners: { type: 'ecdsa', accounts: [owner] } },
          roninWithoutSignedExpiry,
        ),
      ),
      { chain: roninWithoutSignedExpiry, calls: [call] },
    )
    expect(prepared.typedData.primaryType).toBe('SingleChainOps')
    expect(prepared.operation).not.toHaveProperty('expires')
  })

  test('useDevContracts selects the development IntentExecutor, intent id digit 5 and the development signed-expiry list', async () => {
    const ethereum = toEvmChainReference(1)
    const prepared = await prepareIntentExecutorOperation(
      context(
        runtime(
          { owners: { type: 'ecdsa', accounts: [owner] } },
          ethereum,
          'development',
        ),
      ),
      { chain: ethereum, calls: [call] },
    )
    expect(prepared.operation.intentExecutor.toLowerCase()).toBe(
      INTENT_EXECUTOR_ADDRESS_DEV.toLowerCase(),
    )
    expect(prepared.intentId.toString()[0]).toBe('5')
    expect(prepared.typedData.primaryType).toBe('SingleChainOps')
  })

  test('refuses native value anywhere in a batch before reading the account', async () => {
    const workflow = context(nexus())
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.constant(call), { maxLength: 8 }),
        fc.bigInt({ min: 1n, max: 2n ** 256n - 1n }),
        fc.array(fc.constant(call), { maxLength: 8 }),
        async (before, value, after) => {
          const refused = prepareIntentExecutorOperation(workflow, {
            chain: baseWithSignedExpiry,
            calls: [...before, { ...call, value }, ...after],
          })
          await expect(refused).rejects.toBeInstanceOf(
            CallValueNotSupportedError,
          )
          await expect(refused).rejects.toMatchObject({
            context: { chainId: 8453, callIndex: before.length, value },
          })
        },
      ),
    )
    expect(workflow.account.forChain).not.toHaveBeenCalled()
  })

  test('a caller editing the batch cannot change calldata after preparation starts', async () => {
    const calls = [{ ...call, value: 0n }]
    const preparing = prepareIntentExecutorOperation(context(nexus()), {
      chain: baseWithSignedExpiry,
      calls,
    })
    calls[0]!.value = 1n
    calls.push(call)
    expect((await preparing).operation.calls).toEqual([call])
  })

  test('refuses an operation without calls', async () => {
    await expect(
      prepareIntentExecutorOperation(context(nexus()), {
        chain: baseWithSignedExpiry,
        calls: [],
      }),
    ).rejects.toThrow('needs at least one call')
  })

  test.each([
    [
      'a chain outside the signed-expiry list',
      roninWithoutSignedExpiry,
      now + 60,
      'unsupported-chain',
    ],
    ['now', baseWithSignedExpiry, now, 'invalid'],
    ['the past', baseWithSignedExpiry, now - 1, 'invalid'],
    ['a fraction of a second', baseWithSignedExpiry, now + 60.5, 'invalid'],
  ] as const)(
    'refuses an expiry on %s',
    async (_label, chain, expires, reason) => {
      const refused = prepareIntentExecutorOperation(
        context(
          runtime({ owners: { type: 'ecdsa', accounts: [owner] } }, chain),
        ),
        { chain, calls: [call], expires },
      )
      await expect(refused).rejects.toBeInstanceOf(InvalidOperationExpiryError)
      await expect(refused).rejects.toMatchObject({
        context: { chainId: chain.id, expires, now, reason },
      })
    },
  )

  test('refuses an EOA account', async () => {
    await expect(
      prepareIntentExecutorOperation(
        context(runtime({ account: { type: 'eoa' }, eoa: owner })),
        { chain: baseWithSignedExpiry, calls: [call] },
      ),
    ).rejects.toBeInstanceOf(UnsupportedAccountCapabilityError)
  })

  test('refuses a configured EIP-7702 account with no delegation on this chain', async () => {
    const account = runtime({
      account: { type: 'nexus' },
      owners: { type: 'ecdsa', accounts: [owner] },
      eoa: delegated,
    })
    await expect(
      prepareIntentExecutorOperation(
        context({
          ...account,
          construction: { ...account.construction, deployed: false },
        }),
        { chain: baseWithSignedExpiry, calls: [call] },
      ),
    ).rejects.toThrow('existing EIP-7702 delegation')
  })

  test('refuses a one-time-use session', async () => {
    const input = sessionInput()
    if (input.signers?.kind !== 'smart-session') throw new Error('unreachable')
    const grant = input.signers.byChain[baseWithSignedExpiry.id]!
    await expect(
      prepareIntentExecutorOperation(context(nexus()), {
        ...input,
        signers: {
          kind: 'smart-session',
          byChain: {
            [baseWithSignedExpiry.id]: {
              session: {
                ...grant.session,
                oneTimeUse: {} as NonNullable<typeof grant.session.oneTimeUse>,
              },
            },
          },
        },
      }),
    ).rejects.toThrow('one-time-use')
  })

  test('refuses a session without a grant for the chain', async () => {
    await expect(
      prepareIntentExecutorOperation(context(nexus()), {
        ...sessionInput(),
        chain: roninWithoutSignedExpiry,
      }),
    ).rejects.toThrow('No session configured for chain 2020')
  })
})

describe('createIntentId', () => {
  test.each([
    ['production', '4'],
    ['development', '5'],
  ] as const)(
    '%s ids lead with %s, the orchestrator ID_DIGIT in infra argocd/apps/orchestrator/values-{prod,dev}.yaml',
    (environment, digit) => {
      const id = createIntentId(environment)
      expect(id.toString()[0]).toBe(digit)
      expect(id < 10n ** 73n).toBe(true)
    },
  )

  test('refuses a short random source', () => {
    expect(() =>
      createIntentId('production', () => new Uint8Array(29)),
    ).toThrow('Expected 30 random bytes')
  })
})

describe('signIntentExecutorOperation', () => {
  test('exposes the account, intent id, expiry and leg call execution tracking reads', async () => {
    const workflow = context(nexus())
    const prepared = await prepareIntentExecutorOperation(workflow, {
      chain: baseWithSignedExpiry,
      calls: [call],
    })
    const signed = await signIntentExecutorOperation(workflow, prepared)
    const execution: {
      readonly account: Address
      readonly intentId: bigint
      readonly expires?: bigint
      readonly call: { readonly to: Address; readonly data: Hex }
    } = signed

    expect(execution).toMatchObject({
      account: prepared.operation.account,
      intentId: prepared.intentId,
      expires: BigInt(now + 120),
      call: {
        to: INTENT_EXECUTOR_ADDRESS,
        data: encodeIntentExecutorCall(prepared.operation, signed.signature),
      },
    })
  })

  test('omits expires on a chain outside the signed-expiry list', async () => {
    const workflow = context(
      runtime(
        { owners: { type: 'ecdsa', accounts: [owner] } },
        roninWithoutSignedExpiry,
      ),
    )
    const prepared = await prepareIntentExecutorOperation(workflow, {
      chain: roninWithoutSignedExpiry,
      calls: [call],
    })
    const signed = await signIntentExecutorOperation(workflow, prepared)
    expect(signed).not.toHaveProperty('expires')
  })

  test('a Nexus ECDSA owner signs the typed data', async () => {
    const workflow = context(nexus())
    const prepared = await prepareIntentExecutorOperation(workflow, {
      chain: baseWithSignedExpiry,
      calls: [call],
    })
    const signed = await signIntentExecutorOperation(workflow, prepared)

    expect(
      await recoverTypedDataAddress({
        ...prepared.typedData,
        signature: ecdsaInsideNexusEnvelope(signed.signature),
      } as never),
    ).toBe(owner.address)
  })

  test('a passkey owner signs the typed data hash as its WebAuthn challenge', async () => {
    let challenge: Uint8Array | undefined
    const { account: passkey } = signingPasskey({
      signs: (requested) => {
        challenge = requested
        return requested
      },
    })
    const workflow = context(
      runtime({
        account: { type: 'nexus' },
        owners: { type: 'passkey', accounts: [passkey] },
      }),
      {
        signers: {
          [webauthnSignerId(passkey)]: { kind: 'webauthn', account: passkey },
        },
      },
    )
    const prepared = await prepareIntentExecutorOperation(workflow, {
      chain: baseWithSignedExpiry,
      calls: [call],
    })
    const signed = await signIntentExecutorOperation(workflow, prepared)

    expect(challenge).toEqual(hexToBytes(hashTypedData(prepared.typedData)))
    expect(signed.call.data).toBe(
      encodeIntentExecutorCall(prepared.operation, signed.signature),
    )
  })

  test('an EIP-7702 account executes as the EOA, signed by its owner', async () => {
    const workflow = context(
      runtime({
        account: { type: 'nexus' },
        owners: { type: 'ecdsa', accounts: [owner] },
        eoa: delegated,
      }),
    )
    const prepared = await prepareIntentExecutorOperation(workflow, {
      chain: baseWithSignedExpiry,
      calls: [call],
    })
    const signed = await signIntentExecutorOperation(workflow, prepared)

    expect(signed.account).toBe(delegated.address)
    expect(
      await recoverTypedDataAddress({
        ...prepared.typedData,
        signature: ecdsaInsideNexusEnvelope(signed.signature),
      } as never),
    ).toBe(owner.address)
  })

  test('an enabled sudo session signs in mode 1 the same ERC-1271 bytes as direct session typed-data signing', async () => {
    const account = nexus()
    const input = sessionInput()
    const workflow = context(account)
    const prepared = await prepareIntentExecutorOperation(workflow, input)
    const signed = await signIntentExecutorOperation(workflow, prepared)

    expect(prepared.operation.signatureMode).toBe(1)
    if (input.signers?.kind !== 'smart-session') throw new Error('unreachable')
    const direct = await signRuntimeTypedData({
      chain: baseWithSignedExpiry,
      runtime: account,
      signerInvoker: workflow.signerInvoker,
      checkpoints: workflow.checkpoints,
      session: {
        kind: 'smart-session',
        session: input.signers.byChain[baseWithSignedExpiry.id]!.session,
        verifyExecutions: false,
      },
      typedData: prepared.typedData,
    })
    expect(signed.signature).toBe(direct.signature)
  })

  test('an unenabled sudo session signs in mode 5 the raw digest in Smart Session enable mode', async () => {
    const signMessage = vi.spyOn(sessionOwner, 'signMessage')
    const workflow = context(nexus(), { sessionEnabled: false })
    const prepared = await prepareIntentExecutorOperation(
      workflow,
      sessionInput({ enableData }),
    )
    const signed = await signIntentExecutorOperation(workflow, prepared)

    expect(prepared.operation.signatureMode).toBe(5)
    expect((prepared.typedData.message as { op: { vt: Hex } }).op.vt).toBe(
      `0x0205${'00'.repeat(30)}`,
    )
    expect(signMessage).toHaveBeenCalledExactlyOnceWith({
      message: { raw: hashTypedData(prepared.typedData) },
    })
    expect(slice(signed.signature, 0, 1)).toBe(toHex(1, { size: 1 }))
    signMessage.mockRestore()
  })
})
