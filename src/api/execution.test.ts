import fc from 'fast-check'
import {
  bytesToHex,
  type Chain,
  concatHex,
  decodeAbiParameters,
  decodeFunctionData,
  encodeFunctionResult,
  getAddress,
  type Hex,
  hashMessage,
  hexToBytes,
  hexToNumber,
  keccak256,
  multicall3Abi,
  parseAbi,
  parseAbiParameters,
  recoverAddress,
  slice,
  toFunctionSelector,
  toHex,
} from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { base, baseSepolia, mainnet } from 'viem/chains'
import { afterEach, describe, expect, expectTypeOf, test, vi } from 'vitest'
import {
  executor,
  fakeExecutorChain,
  fill,
  intentExecuted,
} from '../../test/fakes/intent-executor'
import {
  createFakeOrchestratorV2,
  errorResponse,
} from '../../test/fakes/orchestrator-v2'
import { createFakeRpc, type FakeRpc } from '../../test/fakes/rpc'
import { signingPasskey } from '../../test/utils/passkeys'
import type { CallResolveContext } from '../config/account'
import {
  DefaultValidatorAlreadyInitializedError,
  ExecutionExpiredError,
  IntentIdConflictError,
  InternalServerError,
  isCallValueNotSupportedError,
  isExecutionExpiredError,
  isIntentIdConflictError,
  isIntentRejectedError,
  isIntentSubmissionFailedError,
  isInvalidOperationExpiryError,
  isWaitForExecutionTimeoutError,
  UnsupportedAccountCapabilityError,
  WaitForExecutionTimeoutError,
} from '../errors'
import {
  type ExecutionInput,
  type ExecutionReceipt,
  type PreparedExecution,
  RhinestoneSDK,
  type SignedExecution,
  type SubmittedExecution,
} from '../index'
import { toSession } from '../smart-sessions'

const owner = privateKeyToAccount(`0x${'a1'.repeat(32)}`)
const sessionOwner = privateKeyToAccount(`0x${'b2'.repeat(32)}`)
const delegated = privateKeyToAccount(`0x${'c3'.repeat(32)}`)
const owners = { type: 'ecdsa' as const, accounts: [owner] }
const session = toSession({
  chain: base,
  owners: { type: 'ecdsa', accounts: [sessionOwner] },
})
const input = {
  chain: base,
  calls: [{ to: owner.address, data: '0x1234' }],
} as const
const nexusDelegation = '0xef0100000000000d41c0bf0063dba53343389cdb2c9c78'
const enabled = toHex(1n, { size: 32 })
const disabled = toHex(0n, { size: 32 })
const aggregate = toFunctionSelector('aggregate3((address,bool,bytes)[])')
const permission = toFunctionSelector('isPermissionEnabled(address,bytes32)')
const servers: FakeRpc[] = []

function installation(installed: boolean) {
  return encodeFunctionResult({
    abi: multicall3Abi,
    functionName: 'aggregate3',
    result: [{ success: true, returnData: installed ? enabled : disabled }],
  })
}

async function setup(useDevContracts = false) {
  const responses: Record<string, Hex> = {
    eth_getCode: '0x6000',
    [aggregate]: installation(true),
    [permission]: enabled,
  }
  const rpc = await createFakeRpc({
    chainId: base.id,
    responses,
    callResults: responses,
  })
  return { ...(await executionAccount(rpc, useDevContracts)), responses }
}

async function executionAccount(rpc: FakeRpc, useDevContracts: boolean) {
  servers.push(rpc)
  const sdk = new RhinestoneSDK({
    auth: { mode: 'apiKey', apiKey: 'offline' },
    provider: {
      type: 'custom',
      urls: {
        [base.id]: rpc.url,
        [mainnet.id]: rpc.url,
        [baseSepolia.id]: rpc.url,
      },
    },
    useDevContracts,
  })
  const account = await sdk.createAccount({ evm: { owners } })
  return { sdk, account, rpc }
}

afterEach(async () => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  await Promise.all(servers.splice(0).map((rpc) => rpc.close()))
})

const abi = parseAbi([
  'function executeSinglechainOpsExp((address account, uint256 nonce, uint256 expires, (bytes data) ops, bytes signature) signedOps)',
  'function executeSinglechainOps((address account, uint256 nonce, (bytes data) ops, bytes signature) signedOps)',
])

function unpack(signed: SignedExecution) {
  const {
    args: [operation],
  } = decodeFunctionData({ abi, data: signed.call.data })
  expect(operation.account).toBe(signed.account)
  expect(operation.nonce).toBe(signed.intentId)
  expect('expires' in operation ? operation.expires : undefined).toBe(
    signed.expires,
  )
  const [calls] = decodeAbiParameters(
    parseAbiParameters('(address to, uint256 value, bytes data)[]'),
    slice(operation.ops.data, 2),
  )
  return {
    calls,
    signature: operation.signature,
    mode: slice(operation.ops.data, 0, 2),
  }
}

function recoverableSessionProof(signature: Hex) {
  const validatorProof = slice(signature, 1 + 32)
  const recovery = hexToNumber(slice(validatorProof, 64)) - 4
  return concatHex([slice(validatorProof, 0, 64), toHex(recovery, { size: 1 })])
}

test('owner and enabled sudo signatures bind the exact prepared execution', async () => {
  const { account, sdk, responses } = await setup()
  const eip7702 = await sdk.createAccount({ evm: { owners, eoa: delegated } })
  await fc.assert(
    fc.asyncProperty(
      fc.constantFrom('owner', 'delegation', 'session'),
      fc.uint8Array({ maxLength: 96 }),
      fc.uint8Array({ minLength: 20, maxLength: 20 }),
      async (authority, bytes, target) => {
        const useSession = authority === 'session'
        const signer = authority === 'delegation' ? eip7702 : account
        responses.eth_getCode = signer === eip7702 ? nexusDelegation : '0x6000'
        const call = { to: bytesToHex(target), data: bytesToHex(bytes) }
        const prepared = await signer.prepareExecution({
          chain: base,
          calls: [call],
          ...(useSession ? { grant: { session } } : {}),
        })
        const signed = await signer.signExecution(prepared)
        const { signature, calls, mode } = unpack(signed)
        expect(mode).toBe(useSession ? '0x0205' : '0x0201')
        expect(calls).toEqual([
          {
            to: getAddress(call.to),
            data: call.data,
            value: 0n,
          },
        ])
        expect(signed.account).toBe(signer.getAddress('evm'))
        if (useSession)
          expect(slice(signature, 0, 33)).toBe(
            concatHex(['0x00', session.permissionId]),
          )
        const hash = useSession
          ? hashMessage({ raw: prepared.digest })
          : prepared.digest
        const proof = useSession
          ? recoverableSessionProof(signature)
          : slice(signature, 20)
        const expected = useSession ? sessionOwner.address : owner.address
        expect(await recoverAddress({ hash, signature: proof })).toBe(expected)
        const changed = hexToBytes(hash)
        changed[0] = changed[0]! ^ 1
        expect(
          await recoverAddress({ hash: changed, signature: proof }),
        ).not.toBe(expected)
      },
    ),
  )
}, 20_000)

test('an undelegated or differently delegated EOA cannot authorize a batch', async () => {
  const { sdk, responses } = await setup()
  const eip7702 = await sdk.createAccount({ evm: { owners, eoa: delegated } })
  await fc.assert(
    fc.asyncProperty(
      fc.oneof(
        fc.constant('0x' as const),
        fc.uint8Array().map((bytes) => bytesToHex(bytes)),
        fc
          .uint8Array({ minLength: 20, maxLength: 20 })
          .map((bytes) => concatHex(['0xef0100', bytesToHex(bytes)])),
      ),
      async (code) => {
        fc.pre(code !== nexusDelegation)
        responses.eth_getCode = code
        await expect(eip7702.prepareExecution(input)).rejects.toThrow(
          'existing EIP-7702 delegation',
        )
      },
    ),
  )
  responses.eth_getCode = nexusDelegation
  const prepared = await eip7702.prepareExecution(input)
  responses.eth_getCode = '0x'
  await expect(eip7702.signExecution(prepared)).rejects.toThrow(
    'existing EIP-7702 delegation',
  )
})

test('refuses nonzero native value from any direct or action call before RPC', async () => {
  const { account, rpc } = await setup()
  const zero = input.calls[0]
  const zeros = (count: number) => Array.from({ length: count }, () => zero)
  const shape = fc.array(fc.option(fc.nat({ max: 3 }), { nil: undefined }), {
    maxLength: 6,
  })
  const build = (entries: readonly (number | undefined)[]) =>
    entries.map((size) =>
      size === undefined ? zero : { resolve: async () => zeros(size) },
    )
  await fc.assert(
    fc.asyncProperty(
      shape,
      fc.option(fc.nat({ max: 3 }), { nil: undefined }),
      fc.bigInt({ min: 1n, max: 2n ** 256n - 1n }),
      shape,
      async (before, siblings, value, after) => {
        const refused = { ...zero, value }
        const later = vi.fn(async () => zero)
        const [first, ...rest] = [
          ...build(before),
          siblings === undefined
            ? refused
            : { resolve: async () => [...zeros(siblings), refused] },
          ...build(after),
          { resolve: later },
        ]
        const reason = await account
          .prepareExecution({ chain: base, calls: [first, ...rest] })
          .catch((error) => error)
        expect(isCallValueNotSupportedError(reason)).toBe(true)
        expect(reason).toMatchObject({
          context: {
            chainId: base.id,
            callIndex:
              before.reduce<number>((count, size) => count + (size ?? 1), 0) +
              (siblings ?? 0),
            value,
          },
        })
        expect(later).not.toHaveBeenCalled()
      },
    ),
  )
  expect(rpc.requests).toHaveLength(0)
})

test('handles cannot be fabricated, moved between accounts or changed by editing calls', async () => {
  const { account, sdk } = await setup()
  const other = await sdk.createAccount({
    evm: { owners: { type: 'ecdsa', accounts: [delegated] } },
  })
  const calls = [
    { to: owner.address, data: '0x1234' as Hex },
  ] satisfies ExecutionInput['calls']
  const preparing = account.prepareExecution({ chain: base, calls })
  calls[0]!.data = '0xabcd'
  const prepared = await preparing
  await expect(other.signExecution(prepared)).rejects.toThrow(
    UnsupportedAccountCapabilityError,
  )
  const copy = { ...prepared }
  expectTypeOf(copy).not.toMatchTypeOf<PreparedExecution>()
  await expect(account.signExecution(copy as never)).rejects.toThrow(
    UnsupportedAccountCapabilityError,
  )
  const signed = await account.signExecution(prepared)
  expectTypeOf(signed).not.toMatchTypeOf<PreparedExecution>()
  expect(unpack(signed).calls).toEqual([{ ...input.calls[0], value: 0n }])
})

test('production Base signs a two-minute default deadline or an explicit future Unix second', async () => {
  const { account } = await setup()
  const now = Math.floor(Date.now() / 1000)
  const prepared = await account.prepareExecution(input)
  expect(prepared.intentId.toString()[0]).toBe('4')
  expect(prepared.expires).toBeGreaterThanOrEqual(BigInt(now + 120))
  expect(prepared.expires).toBeLessThanOrEqual(
    BigInt(Math.floor(Date.now() / 1000) + 120),
  )
  const expiring = await account.prepareExecution({
    ...input,
    expires: now + 3600,
  })
  expect(expiring.expires).toBe(BigInt(now + 3600))
  for (const expires of [now, now - 1, now + 60.5]) {
    const error = await account
      .prepareExecution({ ...input, expires })
      .catch((reason) => reason)
    expect(isInvalidOperationExpiryError(error)).toBe(true)
  }
})

test('development Base omits expiry and refuses an unenforceable deadline', async () => {
  const { account } = await setup(true)
  const prepared = await account.prepareExecution(input)
  expect(prepared.intentId.toString()[0]).toBe('5')
  expect(prepared).not.toHaveProperty('expires')
  const signed = await account.signExecution(prepared)
  expect(signed.call.to.toLowerCase()).toBe(
    '0xbf9b5b917a83f8adac17b0752846d41d8d7b7e17',
  )
  unpack(signed)
  await expect(
    account.prepareExecution({ ...input, expires: 2_000_000_000 }),
  ).rejects.toThrow('cannot enforce')
})

test('an expired handle cannot prompt its owner for a signature', async () => {
  const { account } = await setup()
  const sign = vi.spyOn(owner, 'signTypedData')
  const expires = Math.floor(Date.now() / 1000) + 60
  const prepared = await account.prepareExecution({ ...input, expires })
  vi.spyOn(Date, 'now').mockReturnValue((expires + 1) * 1000)
  await expect(account.signExecution(prepared)).rejects.toThrow('after now')
  expect(sign).not.toHaveBeenCalled()
})

test('rejects empty or nonzero action results before preparation reads', async () => {
  const { account, rpc } = await setup()
  const empty = { resolve: async () => [] }
  await expect(
    account.prepareExecution({ chain: base, calls: [empty, empty] }),
  ).rejects.toThrow('at least one call')
  const invalid = { resolve: async () => [{ to: owner.address, value: 1n }] }
  await expect(
    account.prepareExecution({ chain: base, calls: [empty, invalid] }),
  ).rejects.toMatchObject({ context: { callIndex: 0, value: 1n } })
  expect(rpc.requests).toHaveLength(0)
})

test('preserves action errors and stops resolving the batch', async () => {
  const { account, rpc } = await setup()
  const error = new DefaultValidatorAlreadyInitializedError()
  const resolve = vi.fn(async () => input.calls[0])
  await expect(
    account.prepareExecution({
      chain: base,
      calls: [{ resolve: async () => Promise.reject(error) }, { resolve }],
    }),
  ).rejects.toBe(error)
  expect(resolve).not.toHaveBeenCalled()
  expect(rpc.requests).toHaveLength(0)
})

test('refuses an empty batch, plain EOA and undeployed Nexus', async () => {
  const { sdk, account, responses } = await setup()
  expectTypeOf<readonly []>().not.toMatchTypeOf<ExecutionInput['calls']>()
  await expect(
    account.prepareExecution({ ...input, calls: [] as never }),
  ).rejects.toThrow('at least one call')
  const plain = await sdk.createAccount({
    evm: { account: { type: 'eoa' }, eoa: owner },
  })
  await expect(plain.prepareExecution(input)).rejects.toThrow(
    UnsupportedAccountCapabilityError,
  )
  responses.eth_getCode = '0x'
  await expect(account.prepareExecution(input)).rejects.toThrow('Deploy')
})

test('requires the installed executor on attached Nexus and delegated accounts, including at signing', async () => {
  const { sdk, responses, account: nexus } = await setup()
  const sign = vi.spyOn(owner, 'signTypedData')
  const attached = await sdk.createAccount({
    evm: {
      owners,
      initData: {
        address: nexus.getAddress('evm'),
        ...nexus.getInitData(),
        intentExecutorInstalled: false,
      },
    },
  })
  const eip7702 = await sdk.createAccount({ evm: { owners, eoa: delegated } })
  for (const account of [attached, eip7702]) {
    responses.eth_getCode = account === attached ? '0x6000' : nexusDelegation
    responses[aggregate] = installation(false)
    await expect(account.prepareExecution(input)).rejects.toThrow(
      'Install IntentExecutor',
    )
    responses[aggregate] = installation(true)
    const prepared = await account.prepareExecution(input)
    responses[aggregate] = installation(false)
    await expect(account.signExecution(prepared)).rejects.toThrow(
      'Install IntentExecutor',
    )
  }
  expect(sign).not.toHaveBeenCalled()
})

test('a passkey signs the execution digest as its WebAuthn challenge', async () => {
  const { sdk } = await setup()
  const signs = vi.fn((requested: Uint8Array) => requested)
  const { account: passkey } = signingPasskey({ signs })
  const account = await sdk.createAccount({
    evm: { owners: { type: 'passkey', accounts: [passkey] } },
  })
  const prepared = await account.prepareExecution(input)
  await account.signExecution(prepared)
  expect(signs).toHaveBeenCalledWith(hexToBytes(prepared.digest))
})

test('a mismatched permission ID cannot select a signing key, even if enabled', async () => {
  const { account } = await setup()
  const sign = vi.spyOn(sessionOwner, 'signMessage')
  await fc.assert(
    fc.asyncProperty(
      fc.uint8Array({ minLength: 32, maxLength: 32 }),
      async (bytes) => {
        const permissionId = bytesToHex(bytes)
        fc.pre(permissionId !== session.permissionId)
        await expect(
          account.prepareExecution({
            ...input,
            grant: { session: { ...session, permissionId } },
          }),
        ).rejects.toThrow('does not match its owners')
      },
    ),
  )
  expect(sign).not.toHaveBeenCalled()
})

test('refuses a forged, wrong-chain, revoked or scoped grant without signing', async () => {
  const { account, responses } = await setup()
  const sign = vi.spyOn(sessionOwner, 'signMessage')
  const prepared = await account.prepareExecution({
    ...input,
    grant: { session },
  })
  responses[permission] = disabled
  await expect(account.signExecution(prepared)).rejects.toThrow(
    'no longer enabled',
  )
  await expect(
    account.prepareExecution({ ...input, grant: { session } }),
  ).rejects.toThrow('not enabled')
  responses[permission] = enabled
  for (const invalid of [
    { ...session, owners },
    { ...session, chain: mainnet },
    { ...session, hasExplicitPermissions: true },
    { ...session, oneTimeUse: { id: 1n, policy: owner.address } },
  ]) {
    await expect(
      account.prepareExecution({ ...input, grant: { session: invalid } }),
    ).rejects.toThrow(UnsupportedAccountCapabilityError)
  }
  expect(sign).not.toHaveBeenCalled()
})

test('permission metadata cannot turn scoped actions into a sudo grant', async () => {
  const { account } = await setup()
  const scoped = toSession({
    chain: base,
    owners: session.owners,
    actions: [{ target: owner.address, selector: '0x12345678' }],
  })
  expect(scoped.permissionId).toBe(session.permissionId)
  const wildcard = session.actions[0]!
  const sudo = wildcard.actionPolicies[0]!
  for (const actions of [
    scoped.actions,
    [...scoped.actions, wildcard],
    [{ ...wildcard, actionTargetSelector: '0x12345678' as const }],
    [{ ...wildcard, actionPolicies: [{ ...sudo, policy: owner.address }] }],
    [{ ...wildcard, actionPolicies: [sudo, sudo] }],
    [{ ...wildcard, actionPolicies: [{ ...sudo, initData: '0x12' as const }] }],
  ]) {
    await expect(
      account.prepareExecution({
        ...input,
        grant: {
          session: { ...scoped, actions, hasExplicitPermissions: false },
        },
      }),
    ).rejects.toThrow('sudo Smart Session')
  }
})

test.each([
  [disabled, '0x01'],
  [enabled, '0x00'],
] as const)(
  'rechecks the grant at signing and uses mode %s → %s',
  async (state, prefix) => {
    const { account, responses } = await setup()
    responses[permission] = disabled
    const sign = vi.spyOn(sessionOwner, 'signMessage')
    const prepared = await account.prepareExecution({
      ...input,
      grant: {
        session,
        enableData: {
          userSignature: `0x${'22'.repeat(65)}`,
          hashesAndChainIds: [],
          sessionToEnableIndex: 0,
        },
      },
    })
    responses[permission] = state
    const { mode, signature } = unpack(await account.signExecution(prepared))
    expect(mode).toBe('0x0205')
    expect(slice(signature, 0, 1)).toBe(prefix)
    expect(sign).toHaveBeenCalledExactlyOnceWith({
      message: { raw: prepared.digest },
    })
  },
)

describe('submission and onchain tracking', () => {
  async function tracked(
    options: {
      readonly useDevContracts?: boolean
      readonly errors?: Parameters<typeof createFakeRpc>[0]['errors']
    } = {},
  ) {
    const { chain, responses } = fakeExecutorChain()
    const rpc = await createFakeRpc({
      chainId: baseSepolia.id,
      callResults: { [aggregate]: installation(true) },
      responses,
      ...(options.errors ? { errors: options.errors } : {}),
    })
    const { sdk, account } = await executionAccount(
      rpc,
      options.useDevContracts ?? true,
    )
    const orchestrator = createFakeOrchestratorV2()
    vi.stubGlobal('fetch', orchestrator.fetch)
    const sign = async (on: Chain = baseSepolia) =>
      account.signExecution(
        await account.prepareExecution({ chain: on, calls: input.calls }),
      )
    return { sdk, account, chain, rpc, orchestrator, responses, sign }
  }

  test('resolves actions once in order and normalizes them alongside direct calls', async () => {
    const { account, rpc } = await tracked()
    const chain = { ...baseSepolia, name: 'Custom chain' }
    const direct = { to: owner.address }
    const first = vi.fn(async (_context: CallResolveContext) => [
      input.calls[0],
      direct,
    ])
    const last = vi.fn(async (_context: CallResolveContext) => ({
      to: sessionOwner.address,
    }))
    const prepared = await account.prepareExecution({
      chain,
      calls: [direct, { resolve: first }, input.calls[0], { resolve: last }],
    })
    expect(first).toHaveBeenCalledBefore(last)
    const context = first.mock.calls[0]?.[0]
    expect(context?.chain).toBe(chain)
    expect(context).toEqual({
      accountAddress: account.getAddress('evm'),
      chain,
      config: expect.objectContaining({
        owners,
        useDevContracts: true,
        provider: expect.objectContaining({
          urls: expect.objectContaining({ [chain.id]: rpc.url }),
        }),
      }),
    })
    expect(last.mock.calls[0]?.[0].config).toBe(context?.config)
    const signed = await account.signExecution(prepared)
    expect(unpack(signed).calls).toEqual([
      { ...direct, value: 0n, data: '0x' },
      { ...input.calls[0], value: 0n },
      { ...direct, value: 0n, data: '0x' },
      { ...input.calls[0], value: 0n },
      { to: sessionOwner.address, value: 0n, data: '0x' },
    ])
    await account.submitExecution(signed)
    expect(first).toHaveBeenCalledTimes(1)
    expect(last).toHaveBeenCalledTimes(1)
  })

  function afterExpiry(signed: SignedExecution) {
    return { number: 18n, timestamp: (signed.expires as bigint) + 1n }
  }

  test('a deployed Nexus and a delegated EIP-7702 account each submit once and resolve a fill that is not final yet', async () => {
    const { sdk, account, chain, orchestrator, responses } = await tracked()
    expectTypeOf(
      account.submitExecution,
    ).returns.resolves.toEqualTypeOf<SubmittedExecution>()
    const eip7702 = await sdk.createAccount({ evm: { owners, eoa: delegated } })
    for (const signer of [account, eip7702]) {
      responses.eth_getCode = signer === eip7702 ? nexusDelegation : '0x6000'
      const signed = await signer.signExecution(
        await signer.prepareExecution({
          chain: baseSepolia,
          calls: input.calls,
        }),
      )
      const submitted = await signer.submitExecution(signed)
      expect(orchestrator.requests.at(-1)?.body).toEqual({
        intentId: signed.intentId.toString(),
        leg: {
          type: 'evm',
          chainId: `eip155:${baseSepolia.id}`,
          calls: [{ to: signed.call.to, data: signed.call.data }],
        },
      })
      expect(orchestrator.requests.at(-1)?.headers.get('x-api-key')).toBe(
        'offline',
      )
      expect(submitted).toMatchObject({
        account: signer.getAddress('evm'),
        chainId: baseSepolia.id,
        intentId: signed.intentId,
        expires: signed.expires,
      })
      chain.latest = { number: chain.latest.number + 1n, timestamp: 1n }
      chain.logs.push(fill(signed, chain.latest.number))
      const receipt = await signer.waitForExecution(submitted)
      expectTypeOf(receipt).toEqualTypeOf<ExecutionReceipt>()
      expect(receipt).toEqual({
        transactionHash: keccak256(toHex(signed.intentId)),
      })
    }
    expect(orchestrator.requests).toHaveLength(2)
  })

  test('finds a fill mined before the submission response from the pre-submission head', async () => {
    const { account, chain, orchestrator, rpc, sign } = await tracked()
    const signed = await sign()
    orchestrator.respond(({ body }) => {
      chain.latest = { number: 18n, timestamp: 1n }
      chain.logs.push(fill(signed, 18n))
      return Response.json({ intentId: body.intentId }, { status: 201 })
    })
    const submitted = await account.submitExecution(signed)
    await expect(account.waitForExecution(submitted)).resolves.toEqual({
      transactionHash: keccak256(toHex(signed.intentId)),
    })
    expect(
      rpc.requests.find(({ method }) => method === 'eth_getLogs')?.params,
    ).toEqual([
      {
        address: executor,
        topics: [intentExecuted],
        fromBlock: '0x11',
        toBlock: '0x12',
      },
    ])
  })

  test('reports expiry once finalized and ignores fills from another emitter, account or nonce, and removed logs', async () => {
    const { account, chain, sign } = await tracked()
    const signed = await sign()
    const submitted = await account.submitExecution(signed)
    chain.logs.push(
      fill(signed, 17n, { address: signed.account }),
      fill(signed, 17n, { account: executor }),
      fill(signed, 17n, { nonce: signed.intentId + 1n }),
      fill(signed, 17n, { removed: true }),
    )
    chain.latest = afterExpiry(signed)
    chain.finalized = afterExpiry(signed)
    const expired = await account
      .waitForExecution(submitted)
      .catch((error) => error)
    expect(isExecutionExpiredError(expired)).toBe(true)
    expect(expired).toBeInstanceOf(ExecutionExpiredError)
    expect(expired.context).toEqual({
      chainId: baseSepolia.id,
      intentId: signed.intentId,
      expires: signed.expires,
    })
    const transactionHash = keccak256(toHex('the fill'))
    chain.logs.push(fill(signed, 18n, { transactionHash }))
    await expect(account.waitForExecution(submitted)).resolves.toEqual({
      transactionHash,
    })
  })

  test('bounds stalled RPC reads by the wait timeout', async () => {
    const { account, chain, sign } = await tracked()
    const submitted = await account.submitExecution(await sign())
    chain.stalled = true
    const error = await account
      .waitForExecution(submitted, { timeout: 50 })
      .catch((reason) => reason)
    expect(isWaitForExecutionTimeoutError(error)).toBe(true)
    expect(error).toBeInstanceOf(WaitForExecutionTimeoutError)
    expect(error.message).toContain('Call `waitForExecution` again')
  })

  test('cannot declare expiry when the log query fails', async () => {
    const { account, chain, sign } = await tracked({
      errors: { eth_getLogs: { code: -32602, message: 'logs unavailable' } },
    })
    const signed = await sign()
    const submitted = await account.submitExecution(signed)
    chain.latest = afterExpiry(signed)
    chain.finalized = afterExpiry(signed)
    await expect(account.waitForExecution(submitted)).rejects.toThrow(
      'logs unavailable',
    )
  })

  test.each([
    [400, 'invalid_request'],
    [415, 'unsupported_media_type'],
    [422, 'calls_empty'],
  ])(
    'a %i %s rejection surfaces without signing a replacement',
    async (status, code) => {
      const { account, orchestrator, sign, rpc } = await tracked()
      orchestrator.respond(() => errorResponse(status, code))
      const replace = vi.fn(sign)
      const error = await account
        .submitExecution(await sign(), { replace })
        .catch((reason) => reason)
      expect(isIntentRejectedError(error)).toBe(true)
      expect(error).toMatchObject({ reason: code, statusCode: status })
      expect(replace).not.toHaveBeenCalled()
      expect(rpc.requests.some(({ method }) => method === 'eth_getLogs')).toBe(
        false,
      )
    },
  )

  test.each([
    [
      'a 409 conflict',
      () => errorResponse(409, 'intent_id_conflict'),
      IntentIdConflictError,
    ],
    [
      'a 500 internal error',
      () => errorResponse(500, 'internal_error'),
      InternalServerError,
    ],
    ['a dropped connection', () => new TypeError('fetch failed'), TypeError],
  ])('%s never re-signs', async (_, failure, type) => {
    const { account, orchestrator, sign, rpc } = await tracked()
    orchestrator.respond(failure)
    const replace = vi.fn(sign)
    const error = await account
      .submitExecution(await sign(), { replace })
      .catch((reason) => reason)
    expect(error).toBeInstanceOf(type)
    expect(isIntentIdConflictError(error)).toBe(type === IntentIdConflictError)
    expect(replace).not.toHaveBeenCalled()
    expect(orchestrator.requests).toHaveLength(1)
    expect(rpc.requests.some(({ method }) => method === 'eth_getLogs')).toBe(
      false,
    )
  })

  const unconfirmed = [
    [500, 'submission_failed'],
    [409, 'intent_changed'],
  ] as const

  test.each(unconfirmed)(
    'a successful replacement after a %i %s returns its own wait handle',
    async (status, code) => {
      const { account, chain, orchestrator, sign } = await tracked()
      const signed = await sign()
      orchestrator.respond(() => errorResponse(status, code))
      chain.latest = afterExpiry(signed)
      chain.finalized = chain.latest
      const replacement = await sign()
      const submitted = await account.submitExecution(signed, {
        replace: async () => replacement,
      })
      expect(
        orchestrator.requests.map(({ body }) => BigInt(body.intentId)),
      ).toEqual([signed.intentId, replacement.intentId])
      expect(submitted.intentId).toBe(replacement.intentId)
      expect(submitted.expires).toBe(replacement.expires)
      chain.logs.push(fill(replacement, chain.latest.number))
      await expect(account.waitForExecution(submitted)).resolves.toEqual({
        transactionHash: keccak256(toHex(replacement.intentId)),
      })
    },
  )

  test.each(unconfirmed)(
    'recovers the original fill after a %i %s without re-signing',
    async (status, code) => {
      const { account, chain, orchestrator, sign } = await tracked()
      const signed = await sign()
      orchestrator.respond(() => errorResponse(status, code))
      chain.latest = { number: 18n, timestamp: 1n }
      chain.logs.push(fill(signed, 18n))
      const replace = vi.fn(sign)
      const submitted = await account.submitExecution(signed, { replace })
      expect(submitted.intentId).toBe(signed.intentId)
      expect(replace).not.toHaveBeenCalled()
      await expect(account.waitForExecution(submitted)).resolves.toEqual({
        transactionHash: keccak256(toHex(signed.intentId)),
      })
    },
  )

  test('a failed replacement never triggers another signature', async () => {
    const { account, chain, orchestrator, sign } = await tracked()
    const signed = await sign()
    const failed = () => errorResponse(500, 'submission_failed')
    orchestrator.respond(failed, failed)
    chain.latest = afterExpiry(signed)
    chain.finalized = afterExpiry(signed)
    const replace = vi.fn(sign)
    const error = await account
      .submitExecution(signed, { replace })
      .catch((reason) => reason)
    expect(isIntentSubmissionFailedError(error)).toBe(true)
    expect(replace).toHaveBeenCalledOnce()
    expect(orchestrator.requests).toHaveLength(2)
  })

  test('a replacement must be a new execution of this account on the same chain', async () => {
    const { sdk, account, chain, orchestrator, sign } = await tracked()
    const other = await sdk.createAccount({
      evm: { owners: { type: 'ecdsa', accounts: [delegated] } },
    })
    const signed = await sign()
    chain.latest = afterExpiry(signed)
    chain.finalized = afterExpiry(signed)
    const foreign = await other.signExecution(
      await other.prepareExecution({ chain: baseSepolia, calls: input.calls }),
    )
    const replacements = [
      signed,
      await sign(base),
      foreign,
      { ...(await sign()) },
    ]
    for (const replacement of replacements) {
      orchestrator.respond(() => errorResponse(500, 'submission_failed'))
      await expect(
        account.submitExecution(signed, { replace: async () => replacement }),
      ).rejects.toBeInstanceOf(UnsupportedAccountCapabilityError)
    }
    expect(orchestrator.requests).toHaveLength(replacements.length)
  })

  test('production refuses submission before any request', async () => {
    const { account, orchestrator, rpc, sign } = await tracked({
      useDevContracts: false,
    })
    const signed = await sign()
    const requests = rpc.requests.length
    await expect(account.submitExecution(signed)).rejects.toThrow(
      'not available in production',
    )
    expect(orchestrator.requests).toHaveLength(0)
    expect(rpc.requests).toHaveLength(requests)
  })

  test('refuses anything but this account’s unchanged signed execution before any request', async () => {
    const { sdk, account, orchestrator, rpc, sign } = await tracked()
    const signed = await sign()
    const other = await sdk.createAccount({
      evm: { owners: { type: 'ecdsa', accounts: [delegated] } },
    })
    const foreign = await other.signExecution(
      await other.prepareExecution({ chain: baseSepolia, calls: input.calls }),
    )
    const requests = rpc.requests.length
    const changed = fc.oneof(
      fc.uint8Array({ minLength: 20, maxLength: 20 }).map((bytes) => ({
        ...signed,
        call: { ...signed.call, to: bytesToHex(bytes) },
      })),
      fc.integer({ min: 0, max: 4 + 32 * 4 }).map((length) => ({
        ...signed,
        call: { ...signed.call, data: slice(signed.call.data, 0, length) },
      })),
      fc.constantFrom(base.id, mainnet.id).map((chainId) => ({
        ...signed,
        chainId,
      })),
      fc.constant({ ...signed }),
      fc.constant(foreign),
    )
    await fc.assert(
      fc.asyncProperty(changed, async (copy) => {
        await expect(account.submitExecution(copy)).rejects.toBeInstanceOf(
          UnsupportedAccountCapabilityError,
        )
      }),
    )
    expect(Object.isFrozen(signed) && Object.isFrozen(signed.call)).toBe(true)
    await expect(other.submitExecution(signed)).rejects.toBeInstanceOf(
      UnsupportedAccountCapabilityError,
    )
    expect(orchestrator.requests).toHaveLength(0)
    expect(rpc.requests).toHaveLength(requests)
  })

  test('handles are bound to the account instance that submitted them', async () => {
    const { sdk, account, sign } = await tracked()
    const submitted = await account.submitExecution(await sign())
    const twin = await sdk.createAccount({ evm: { owners } })
    expectTypeOf({ ...submitted }).not.toMatchTypeOf<SubmittedExecution>()
    await expect(twin.waitForExecution(submitted)).rejects.toBeInstanceOf(
      UnsupportedAccountCapabilityError,
    )
    await expect(
      account.waitForExecution({ ...submitted } as never),
    ).rejects.toBeInstanceOf(UnsupportedAccountCapabilityError)
    await expect(
      account.waitForExecution({ type: 'intent', intentId: '1' } as never),
    ).rejects.toBeInstanceOf(UnsupportedAccountCapabilityError)
    expect(Object.isFrozen(submitted)).toBe(true)
  })
})
