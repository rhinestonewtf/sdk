import { p256 } from '@noble/curves/nist'
import { base58, base64, base64urlnopad } from '@scure/base'
import { getSwigCodec } from '@swig-wallet/coder'
import {
  getEvmPersonalSignPrefix,
  getSignInstructionContext,
  SolInstruction,
  Swig,
} from '@swig-wallet/lib'
import { bytesToHex, hexToBytes, sha256 } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { base } from 'viem/chains'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { createFakeOrchestratorV2 } from '../../test/fakes/orchestrator-v2'
import {
  createFakeSolanaRpc,
  type FakeSolanaRpc,
} from '../../test/fakes/solana-rpc'
import {
  type FakeSwigRole,
  swigAccountData,
  withRoleCounter,
} from '../../test/fakes/swig'
import { signingPasskey } from '../../test/utils/passkeys'
import {
  AccountVmNotConfiguredError,
  isExecutionExpiredError,
  isSolanaInstructionNotSupportedError,
  isWaitForExecutionTimeoutError,
  UnsupportedAccountCapabilityError,
} from '../errors'
import { RhinestoneSDK } from '../index'
import {
  type SignedSolanaExecution,
  type SolanaInstruction,
  type SolanaOwner,
  solanaAddress,
  solanaDevnet,
} from '../solana'

const SWIG_PROGRAM = 'swigypWHEksbC64pWKwah1WTeh9JXwx8H1rJHLdbQMB'
const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'
const COMPUTE_BUDGET = 'ComputeBudget111111111111111111111111111111'
const CLOCK_SYSVAR = 'SysvarC1ock11111111111111111111111111111111'
const PRECOMPILE_SIGNATURE_OFFSET = 16 + 33
const PRECOMPILE_MESSAGE_OFFSET = PRECOMPILE_SIGNATURE_OFFSET + 64
const SIGN_V2_HEADER_LENGTH = 8
const SECP256R1_AUTHORITY_LENGTH = 17
const OWNER_KEY = `0x${'a7'.repeat(32)}` as const
const owner = privateKeyToAccount(OWNER_KEY)
const source = solanaAddress('7vQDpvZtkebG86pDVWMfWqPt5d463gFFXW9VcLRQsLoq')
const destination = solanaAddress(
  'F5DJQ8TKFBvmjQ8wkH4H4DxRrYJgcGDhTLTWCbZApJyx',
)

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function transfer(wallet: string): SolanaInstruction {
  return {
    programId: TOKEN_PROGRAM,
    accounts: [
      { pubkey: source, isSigner: false, isWritable: true },
      { pubkey: destination, isSigner: false, isWritable: true },
      { pubkey: wallet, isSigner: true, isWritable: false },
    ],
    data: base64.encode(Uint8Array.of(3, 64, 66, 15, 0, 0, 0, 0, 0)),
  }
}

async function setup(
  options: {
    readonly owner?: SolanaOwner
    readonly role?: FakeSwigRole
    readonly useDevContracts?: boolean
    readonly swig?: 'missing' | 'v1'
    readonly evm?: boolean
  } = {},
) {
  const rpc = createFakeSolanaRpc()
  vi.stubGlobal('fetch', rpc.fetch)
  const orchestrator = createFakeOrchestratorV2()
  vi.stubGlobal('fetch', orchestrator.fetch)
  const sdk = new RhinestoneSDK({
    auth: { mode: 'apiKey', apiKey: 'offline' },
    useDevContracts: options.useDevContracts ?? true,
  })
  const solana = { owner: options.owner ?? { type: 'ecdsa', account: owner } }
  const account = await sdk.createAccount(
    options.evm
      ? { evm: { owners: { type: 'ecdsa', accounts: [owner] } }, solana }
      : { solana },
  )
  const swig = account.config.solana.swig
  const wallet = account.getAddress('solana')
  const role = options.role ?? {
    id: 0,
    kind: 'secp256k1' as const,
    privateKey: hexToBytes(OWNER_KEY),
    counter: 4,
  }
  if (options.swig !== 'missing') {
    rpc.accounts.set(swig, {
      owner: SWIG_PROGRAM,
      data: swigAccountData([role], options.swig === 'v1' ? 'v1' : 'v2'),
    })
  }
  rpc.finalize()
  return { sdk, account, rpc, orchestrator, swig, wallet }
}

function consume(rpc: FakeSolanaRpc, swig: string, counter: number) {
  const stored = rpc.accounts.get(swig)
  if (!stored) throw new Error('missing Swig')
  rpc.accounts.set(swig, {
    ...stored,
    data: withRoleCounter(stored.data, 0, counter),
  })
}

function land(
  rpc: FakeSolanaRpc,
  swig: string,
  signed: SignedSolanaExecution,
  counter: number,
) {
  const data = base64.decode(signed.instructions.at(-1)?.data ?? '')
  rpc.confirmed = signed.slot + 3n
  consume(rpc, swig, counter)
  const signature = base58.encode(sha256(data, 'bytes'))
  rpc.transactions.push({
    signature,
    slot: rpc.confirmed,
    accounts: [swig],
    instructions: [{ programId: SWIG_PROGRAM, data }],
  })
  return signature
}

function wire(instruction: {
  programId: { toBase58(): string }
  keys: readonly {
    pubkey: { toBase58(): string }
    isSigner: boolean
    isWritable: boolean
  }[]
  data: Uint8Array
}): SolanaInstruction {
  return {
    programId: instruction.programId.toBase58(),
    accounts: instruction.keys.map((meta) => ({
      pubkey: meta.pubkey.toBase58(),
      isSigner: meta.isSigner,
      isWritable: meta.isWritable,
    })),
    data: base64.encode(instruction.data),
  }
}

async function referenceInstructions(
  rpc: FakeSolanaRpc,
  swig: string,
  wallet: string,
  slot: bigint,
  signingFn: (message: Uint8Array) => Promise<unknown>,
) {
  const stored = rpc.accounts.get(swig)
  if (!stored) throw new Error('missing Swig')
  const instruction = transfer(wallet)
  const context = await getSignInstructionContext(
    new Swig(swig, getSwigCodec().decode(stored.data)),
    0,
    [
      SolInstruction.from({
        programId: instruction.programId,
        keys: instruction.accounts,
        data: base64.decode(instruction.data),
      } as never),
    ],
    false,
    { payer: CLOCK_SYSVAR, currentSlot: slot, signingFn } as never,
  )
  return context.getWeb3Instructions().map(wire)
}

async function signedTransfer(context: Awaited<ReturnType<typeof setup>>) {
  return context.account.signExecution(
    await context.account.prepareExecution({
      chain: solanaDevnet,
      instructions: [transfer(context.wallet)],
    }),
  )
}

describe('Solana execution through the account Swig', () => {
  test('an ECDSA owner runs instructions end to end, signed as the Swig SDK signs', async () => {
    const context = await setup()
    const { account, rpc, orchestrator, swig, wallet } = context

    const prepared = await account.prepareExecution({
      chain: solanaDevnet,
      instructions: [transfer(wallet)],
    })
    expect(prepared).toMatchObject({
      chain: solanaDevnet.caip2,
      swig,
      roleId: 0,
    })
    const signed = await account.signExecution(prepared)
    expect(signed.slot).toBe(rpc.confirmed)
    expect(signed.instructions).toEqual(
      await referenceInstructions(
        rpc,
        swig,
        wallet,
        signed.slot,
        async (message) => ({
          signature: hexToBytes(
            await owner.signMessage({
              message: new TextDecoder().decode(message),
            }),
          ),
          prefix: getEvmPersonalSignPrefix(message.length),
        }),
      ),
    )

    const submitted = await account.submitExecution(signed)
    expect(orchestrator.requests.map(({ body }) => body)).toEqual([
      {
        intentId: signed.intentId.toString(),
        leg: {
          type: 'svm',
          chainId: solanaDevnet.caip2,
          instructions: signed.instructions,
          validUntil: {
            unixSeconds: Number(signed.expires),
            slot: (signed.slot + 60n).toString(),
          },
        },
      },
    ])

    rpc.transactions.push({
      signature: base58.encode(new Uint8Array(64).fill(9)),
      slot: signed.slot + 2n,
      accounts: [swig],
      instructions: [{ programId: SWIG_PROGRAM, data: Uint8Array.of(11) }],
    })
    const signature = land(rpc, swig, signed, 5)
    await expect(account.waitForExecution(submitted)).resolves.toEqual({
      signature,
      slot: signed.slot + 3n,
    })
  })

  test('a passkey owner authorizes through the secp256r1 precompile', async () => {
    const passkey = signingPasskey()
    const context = await setup({
      owner: { type: 'passkey', account: passkey.account },
      role: {
        id: 0,
        kind: 'secp256r1',
        publicKey: passkey.compressedPublicKey,
        counter: 0,
      },
    })
    const signed = await signedTransfer(context)
    const [verify, swigInstruction] = signed.instructions
    if (!verify || !swigInstruction) throw new Error('missing instructions')

    const precompile = base64.decode(verify.data)
    const signature = precompile.subarray(
      PRECOMPILE_SIGNATURE_OFFSET,
      PRECOMPILE_MESSAGE_OFFSET,
    )
    const verified = precompile.subarray(PRECOMPILE_MESSAGE_OFFSET)
    const data = base64.decode(swigInstruction.data)
    const compactLength = new DataView(data.buffer, data.byteOffset).getUint16(
      2,
      true,
    )
    const webAuthn = data.subarray(
      SIGN_V2_HEADER_LENGTH + compactLength + SECP256R1_AUTHORITY_LENGTH,
    )
    const authenticatorLength = new DataView(
      webAuthn.buffer,
      webAuthn.byteOffset,
    ).getUint16(2, true)
    const clientDataJSON = webAuthn.subarray(6 + authenticatorLength)

    let challenge: Uint8Array | undefined
    expect(signed.instructions).toEqual(
      await referenceInstructions(
        context.rpc,
        context.swig,
        context.wallet,
        signed.slot,
        async (message) => {
          challenge = message
          return { signature, prefix: webAuthn, message: verified }
        },
      ),
    )
    expect(webAuthn.subarray(0, 2)).toEqual(Uint8Array.of(2, 0))
    const clientData = JSON.parse(new TextDecoder().decode(clientDataJSON)) as {
      challenge: string
    }
    expect(challenge && base64urlnopad.encode(challenge)).toBe(
      clientData.challenge,
    )
    expect(
      p256.verify(
        signature,
        sha256(verified, 'bytes'),
        hexToBytes(passkey.compressedPublicKey),
      ),
    ).toBe(true)
    expect(BigInt(bytesToHex(signature.subarray(32)))).toBeLessThanOrEqual(
      p256.CURVE.n / 2n,
    )
  })

  test('expiry is final only once a finalized slot passes the signature window', async () => {
    const context = await setup()
    const signed = await signedTransfer(context)
    const submitted = await context.account.submitExecution(signed)
    const { rpc } = context

    rpc.confirmed = signed.slot + 61n
    const pending = await context.account
      .waitForExecution(submitted, { timeout: 20 })
      .catch((error) => error)
    expect(isWaitForExecutionTimeoutError(pending)).toBe(true)

    rpc.finalize()
    const expired = await context.account
      .waitForExecution(submitted)
      .catch((error) => error)
    expect(isExecutionExpiredError(expired)).toBe(true)
    expect(expired.context).toEqual({
      chainId: 792703810,
      intentId: signed.intentId,
      expires: signed.expires,
    })
  })

  test('expires counts only the window left once the owner signs, and a lapsed window is refused', async () => {
    const lagging = (slots: bigint) => {
      let rpc: FakeSolanaRpc | undefined
      const account = {
        ...owner,
        async signMessage(parameters: Parameters<typeof owner.signMessage>[0]) {
          if (rpc) rpc.confirmed += slots
          return owner.signMessage(parameters)
        },
      }
      return {
        owner: { type: 'ecdsa', account } as const,
        attach: (fake: FakeSolanaRpc) => {
          rpc = fake
        },
      }
    }
    vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000)

    const slow = lagging(40n)
    const context = await setup({ owner: slow.owner })
    slow.attach(context.rpc)
    const signed = await signedTransfer(context)
    expect(signed.expires).toBe(1_700_000_008n)
    await context.account.submitExecution(signed)
    expect(context.orchestrator.requests.at(-1)?.body).toMatchObject({
      leg: { validUntil: { unixSeconds: 1_700_000_008 } },
    })

    const lapsed = lagging(60n)
    const refused = await setup({ owner: lapsed.owner })
    lapsed.attach(refused.rpc)
    const error = await signedTransfer(refused).catch((reason) => reason)
    expect(isExecutionExpiredError(error)).toBe(true)
    expect(error.context).toMatchObject({
      chainId: 792703810,
      expires: 1_700_000_000n,
    })
    expect(refused.orchestrator.requests).toHaveLength(0)
  })

  test.each([
    ['closed', (rpc: FakeSolanaRpc, swig: string) => rpc.accounts.delete(swig)],
    [
      'unreadable',
      (rpc: FakeSolanaRpc, swig: string) =>
        rpc.accounts.set(swig, {
          owner: SWIG_PROGRAM,
          data: new Uint8Array(12),
        }),
    ],
    [
      'without the role',
      (rpc: FakeSolanaRpc, swig: string) =>
        rpc.accounts.set(swig, {
          owner: SWIG_PROGRAM,
          data: swigAccountData([]),
        }),
    ],
  ])('finds a landed execution once its Swig is %s', async (_, change) => {
    const context = await setup()
    const signed = await signedTransfer(context)
    const submitted = await context.account.submitExecution(signed)
    const signature = land(context.rpc, context.swig, signed, 5)
    change(context.rpc, context.swig)

    await expect(context.account.waitForExecution(submitted)).resolves.toEqual({
      signature,
      slot: signed.slot + 3n,
    })
  })

  test('a finalized window is always searched before expiry, whatever the Swig state says', async () => {
    const context = await setup()
    const signed = await signedTransfer(context)
    const submitted = await context.account.submitExecution(signed)
    const signature = land(context.rpc, context.swig, signed, 5)
    consume(context.rpc, context.swig, 0)
    context.rpc.confirmed = signed.slot + 61n
    context.rpc.finalize()

    await expect(context.account.waitForExecution(submitted)).resolves.toEqual({
      signature,
      slot: signed.slot + 3n,
    })
  })

  test('a counter consumed by another payload never reports this execution', async () => {
    const context = await setup()
    const signed = await signedTransfer(context)
    const submitted = await context.account.submitExecution(signed)
    const { rpc, swig } = context
    consume(rpc, swig, 5)
    rpc.transactions.push({
      signature: base58.encode(new Uint8Array(64).fill(7)),
      slot: signed.slot + 1n,
      accounts: [swig],
      instructions: [{ programId: SWIG_PROGRAM, data: Uint8Array.of(11, 0) }],
    })
    rpc.confirmed = signed.slot + 61n
    rpc.finalize()

    const error = await context.account
      .waitForExecution(submitted)
      .catch((reason) => reason)
    expect(isExecutionExpiredError(error)).toBe(true)
  })

  test.each([
    [
      'another signer',
      (wallet: string): SolanaInstruction => ({
        ...transfer(wallet),
        accounts: [{ pubkey: destination, isSigner: true, isWritable: true }],
      }),
      `needs a signature from ${destination}`,
    ],
    [
      'a compute budget',
      (wallet: string): SolanaInstruction => ({
        ...transfer(wallet),
        programId: COMPUTE_BUDGET,
      }),
      'the relayer sets the compute budget',
    ],
    [
      'a malformed program id',
      (wallet: string): SolanaInstruction => ({
        ...transfer(wallet),
        programId: 'not base58',
      }),
      'not a valid Solana instruction',
    ],
  ])(
    'refuses an instruction with %s before reading the chain',
    async (_, build, reason) => {
      const context = await setup()
      const requests = context.rpc.requests.length
      const error = await context.account
        .prepareExecution({
          chain: solanaDevnet,
          instructions: [transfer(context.wallet), build(context.wallet)],
        })
        .catch((reason) => reason)
      expect(isSolanaInstructionNotSupportedError(error)).toBe(true)
      expect(error.context.instructionIndex).toBe(1)
      expect(error.message).toContain(reason)
      expect(context.rpc.requests.length).toBe(requests)
    },
  )

  test.each([
    [
      'a Swig that does not exist',
      { swig: 'missing' as const },
      'does not exist yet',
    ],
    ['a legacy Swig', { swig: 'v1' as const }, 'legacy account layout'],
    [
      'a Swig the owner has no role on',
      {
        role: {
          id: 0,
          kind: 'secp256k1' as const,
          privateKey: Uint8Array.of(...new Uint8Array(31), 9),
          counter: 0,
        },
      },
      'has no role on Swig',
    ],
  ])('refuses %s', async (_, options, message) => {
    const context = await setup(options)
    const error = await context.account
      .prepareExecution({
        chain: solanaDevnet,
        instructions: [transfer(context.wallet)],
      })
      .catch((reason) => reason)
    expect(error).toBeInstanceOf(UnsupportedAccountCapabilityError)
    expect(error.message).toContain(message)
  })

  test('production refuses submission before any request', async () => {
    const context = await setup({ useDevContracts: false })
    const signed = await signedTransfer(context)
    await expect(context.account.submitExecution(signed)).rejects.toThrow(
      'not available in production',
    )
    expect(context.orchestrator.requests).toHaveLength(0)
  })

  test('accepts @solana/web3.js instructions as the same instruction', async () => {
    const context = await setup()
    const json = transfer(context.wallet)
    const key = (value: string) => ({ toBase58: () => value })
    const fromJson = await signedTransfer(context)
    const fromWeb3 = await context.account.signExecution(
      await context.account.prepareExecution({
        chain: solanaDevnet,
        instructions: [
          {
            programId: key(json.programId),
            keys: json.accounts.map((meta) => ({
              ...meta,
              pubkey: key(meta.pubkey),
            })),
            data: base64.decode(json.data),
          },
        ],
      }),
    )
    expect(fromWeb3.instructions).toEqual(fromJson.instructions)
  })

  test('refuses an empty batch and a cluster orchestrator-v2 does not serve', async () => {
    const context = await setup()
    const empty = await context.account
      .prepareExecution({ chain: solanaDevnet, instructions: [] } as never)
      .catch((reason) => reason)
    expect(isSolanaInstructionNotSupportedError(empty)).toBe(true)
    await expect(
      context.account.prepareExecution({
        chain: {
          ...solanaDevnet,
          caip2: 'solana:4uhcVJyU9pJkvQyS88uRDiswHXSCkY3z',
        },
        instructions: [transfer(context.wallet)],
      }),
    ).rejects.toThrow('are not supported')
  })

  test('submits a low-s passkey signature and refuses an assertion too large for the program', async () => {
    const passkey = signingPasskey()
    const order = p256.CURVE.n
    const highS = {
      ...passkey.account,
      async sign(parameters: { hash: `0x${string}` }) {
        const result = await passkey.account.sign(parameters)
        const bytes = hexToBytes(result.signature)
        const s = order - BigInt(bytesToHex(bytes.subarray(32, 64)))
        return {
          ...result,
          signature:
            `${bytesToHex(bytes.subarray(0, 32))}${s.toString(16).padStart(64, '0')}` as `0x${string}`,
        }
      },
    }
    const role = {
      id: 0,
      kind: 'secp256r1' as const,
      publicKey: passkey.compressedPublicKey,
      counter: 0,
    }
    const context = await setup({
      owner: { type: 'passkey', account: highS },
      role,
    })
    const [verify] = (await signedTransfer(context)).instructions
    const precompile = base64.decode(verify?.data ?? '')
    const signature = precompile.subarray(
      PRECOMPILE_SIGNATURE_OFFSET,
      PRECOMPILE_MESSAGE_OFFSET,
    )
    expect(BigInt(bytesToHex(signature.subarray(32)))).toBeLessThanOrEqual(
      order / 2n,
    )
    expect(
      p256.verify(
        signature,
        sha256(precompile.subarray(PRECOMPILE_MESSAGE_OFFSET), 'bytes'),
        hexToBytes(passkey.compressedPublicKey),
      ),
    ).toBe(true)

    const oversized = {
      ...passkey.account,
      async sign(parameters: { hash: `0x${string}` }) {
        const result = await passkey.account.sign(parameters)
        return {
          ...result,
          webauthn: {
            ...result.webauthn,
            authenticatorData: `0x${'00'.repeat(196)}` as `0x${string}`,
          },
        }
      },
    }
    const refused = await setup({
      owner: { type: 'passkey', account: oversized },
      role,
    })
    await expect(signedTransfer(refused)).rejects.toThrow(
      'does not fit what the Swig program accepts',
    )
  })

  test('finds the execution past a full page of newer, failed and older Swig transactions', async () => {
    const context = await setup()
    const { rpc, swig } = context
    const signed = await signedTransfer(context)
    const submitted = await context.account.submitExecution(signed)
    const data = base64.decode(signed.instructions.at(-1)?.data ?? '')
    rpc.transactions.push({
      signature: base58.encode(new Uint8Array(64).fill(1)),
      slot: signed.slot - 1n,
      accounts: [swig],
      instructions: [{ programId: SWIG_PROGRAM, data }],
    })
    const signature = land(rpc, swig, signed, 5)
    rpc.transactions.push({
      signature: base58.encode(new Uint8Array(64).fill(2)),
      slot: signed.slot + 3n,
      failed: true,
      accounts: [swig],
      instructions: [{ programId: SWIG_PROGRAM, data }],
    })
    for (let index = 0; index < 100; index++) {
      rpc.transactions.push({
        signature: base58.encode(
          Uint8Array.from({ length: 64 }, () => index + 10),
        ),
        slot: signed.slot + 61n + BigInt(index),
        accounts: [swig],
        instructions: [{ programId: SWIG_PROGRAM, data }],
      })
    }
    await expect(context.account.waitForExecution(submitted)).resolves.toEqual({
      signature,
      slot: signed.slot + 3n,
    })
  })

  test('a closed Swig expires the execution and the loop honors its deadline', async () => {
    const context = await setup()
    const signed = await signedTransfer(context)
    const submitted = await context.account.submitExecution(signed)
    let now = Date.now()
    vi.spyOn(Date, 'now').mockImplementation(() => {
      now += 10_000
      return now
    })
    const timedOut = await context.account
      .waitForExecution(submitted, { timeout: 5_000 })
      .catch((reason) => reason)
    expect(isWaitForExecutionTimeoutError(timedOut)).toBe(true)
    vi.mocked(Date.now).mockRestore()

    context.rpc.accounts.delete(context.swig)
    context.rpc.confirmed = signed.slot + 61n
    context.rpc.finalize()
    const expired = await context.account
      .waitForExecution(submitted)
      .catch((reason) => reason)
    expect(isExecutionExpiredError(expired)).toBe(true)
  })

  test('handles only work on the account instance that issued them', async () => {
    const first = await setup()
    const second = await setup()
    const prepared = await first.account.prepareExecution({
      chain: solanaDevnet,
      instructions: [transfer(first.wallet)],
    })
    await expect(second.account.signExecution(prepared)).rejects.toThrow(
      'original handle returned by prepareExecution',
    )
    const signed = await first.account.signExecution(prepared)
    await expect(second.account.submitExecution(signed)).rejects.toThrow(
      'unchanged result of signExecution',
    )
    await expect(first.account.submitExecution({ ...signed })).rejects.toThrow(
      'unchanged result of signExecution',
    )
    const submitted = await first.account.submitExecution(signed)
    await expect(second.account.waitForExecution(submitted)).rejects.toThrow(
      'original handle returned by submitExecution',
    )
  })

  test('an account managing both VMs routes each step by its input', async () => {
    const context = await setup({ evm: true })
    const signed = await signedTransfer(context)
    const submitted = await context.account.submitExecution(signed)
    const signature = land(context.rpc, context.swig, signed, 5)
    await expect(
      context.account.waitForExecution(submitted),
    ).resolves.toMatchObject({
      signature,
    })
  })

  test('a Solana-only account refuses EVM calls', async () => {
    const context = await setup()
    await expect(
      context.account.prepareExecution({
        chain: base,
        calls: [{ to: owner.address }],
      } as never),
    ).rejects.toBeInstanceOf(AccountVmNotConfiguredError)
  })

  test('an EVM-only account refuses Solana instructions', async () => {
    const context = await setup()
    const evmOnly = await context.sdk.createAccount({
      evm: { owners: { type: 'ecdsa', accounts: [owner] } },
    })
    await expect(
      evmOnly.prepareExecution({
        chain: solanaDevnet,
        instructions: [transfer(context.wallet)],
      } as never),
    ).rejects.toBeInstanceOf(AccountVmNotConfiguredError)
  })
})
