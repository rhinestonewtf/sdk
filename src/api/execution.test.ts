import fc from 'fast-check'
import {
  bytesToHex,
  concatHex,
  decodeAbiParameters,
  decodeFunctionData,
  encodeFunctionResult,
  getAddress,
  type Hex,
  hashMessage,
  hexToBytes,
  hexToNumber,
  multicall3Abi,
  parseAbi,
  parseAbiParameters,
  recoverAddress,
  slice,
  toFunctionSelector,
  toHex,
} from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { base, mainnet } from 'viem/chains'
import { afterEach, expect, expectTypeOf, test, vi } from 'vitest'
import { createFakeRpc, type FakeRpc } from '../../test/fakes/rpc'
import { signingPasskey } from '../../test/utils/passkeys'
import {
  isCallValueNotSupportedError,
  isInvalidOperationExpiryError,
  UnsupportedAccountCapabilityError,
} from '../errors'
import {
  type ExecutionInput,
  type PreparedExecution,
  RhinestoneSDK,
  type SignedExecution,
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
  servers.push(rpc)
  const sdk = new RhinestoneSDK({
    auth: { mode: 'apiKey', apiKey: 'offline' },
    provider: {
      type: 'custom',
      urls: { [base.id]: rpc.url, [mainnet.id]: rpc.url },
    },
    useDevContracts,
  })
  const account = await sdk.createAccount({ evm: { owners } })
  return { sdk, account, responses, rpc }
}

afterEach(async () => {
  vi.restoreAllMocks()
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

test('refuses nonzero native value anywhere in the batch before RPC', async () => {
  const { account, rpc } = await setup()
  const batch = fc.array(fc.constant(input.calls[0]), { maxLength: 8 })
  await fc.assert(
    fc.asyncProperty(
      batch,
      fc.bigInt({ min: 1n, max: 2n ** 256n - 1n }),
      batch,
      async (before, value, after) => {
        const calls = [...before, { ...input.calls[0], value }, ...after]
        const [first, ...rest] = calls
        const reason = await account
          .prepareExecution({
            chain: base,
            calls: [first, ...rest],
          })
          .catch((error) => error)
        expect(isCallValueNotSupportedError(reason)).toBe(true)
        expect(reason).toMatchObject({
          context: { chainId: base.id, callIndex: before.length, value },
        })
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

test('a grant with enable data signs the execution in enable-and-use mode', async () => {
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
  const { mode, signature } = unpack(await account.signExecution(prepared))
  expect(mode).toBe('0x0205')
  expect(slice(signature, 0, 1)).toBe('0x01')
  expect(sign).toHaveBeenCalledExactlyOnceWith({
    message: { raw: prepared.digest },
  })
})
