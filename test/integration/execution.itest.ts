import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import fc from 'fast-check'
import {
  createPublicClient,
  createTestClient,
  createWalletClient,
  encodeFunctionData,
  erc20Abi,
  type Hash,
  hashMessage,
  hashTypedData,
  http,
  parseAbi,
  parseEther,
} from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { baseSepolia as chain } from 'viem/chains'
import { expect, onTestFinished, test, vi } from 'vitest'
import { type ExecutionInput, RhinestoneSDK } from '../../src'
import * as passkeys from '../../src/actions/passkeys'
import { WEBAUTHN_VALIDATOR_ADDRESS } from '../../src/evm'
import { toSession } from '../../src/smart-sessions'
import { createFakeOrchestratorV2 } from '../fakes/orchestrator-v2'
import { propertyParameters } from '../utils/property'

function fork() {
  const anvil = spawn(
    'anvil',
    [
      '--fork-url',
      chain.rpcUrls.default.http[0],
      '--hardfork',
      'prague',
      '--port',
      '0',
      '--accounts',
      '0',
    ],
    { stdio: ['ignore', 'pipe', 'inherit'] },
  )
  const ready = new Promise<string>((resolve, reject) => {
    anvil.once('error', reject)
    anvil.once('exit', () => reject(new Error('Anvil exited before listening')))
    createInterface({ input: anvil.stdout }).on('line', (line) => {
      const address = line.match(/Listening on (127\.0\.0\.1:\d+)/)?.[1]
      if (address) resolve(`http://${address}`)
    })
  })
  return { ready, stop: () => anvil.kill() }
}

const newOwner = () => privateKeyToAccount(generatePrivateKey())

async function setup() {
  const anvil = fork()
  onTestFinished(() => {
    vi.unstubAllGlobals()
    anvil.stop()
  })
  const url = await anvil.ready
  const transport = http(url)
  const rpc = createPublicClient({ chain, transport })
  const relayer = newOwner()
  const wallet = createWalletClient({ chain, transport, account: relayer })
  await createTestClient({ chain, transport, mode: 'anvil' }).setBalance({
    address: relayer.address,
    value: parseEther('1'),
  })
  const orchestrator = createFakeOrchestratorV2()
  vi.stubGlobal('fetch', orchestrator.fetch)
  const sdk = new RhinestoneSDK({
    auth: { mode: 'apiKey', apiKey: 'fork' },
    provider: { type: 'custom', urls: { [chain.id]: url } },
    useDevContracts: true,
  })
  async function deploy(owner: ReturnType<typeof newOwner>, sessions = false) {
    const account = await sdk.createAccount({
      evm: {
        owners: { type: 'ecdsa', accounts: [owner] },
        sessions: { enabled: sessions },
      },
    })
    const { factory, factoryData } = account.getInitData()
    const deployment = await wallet.sendTransaction({
      to: factory,
      data: factoryData,
      gas: 9_000_000n,
    })
    expect(
      (await rpc.waitForTransactionReceipt({ hash: deployment })).status,
    ).toBe('success')
    return account
  }
  async function execute(
    account: Awaited<ReturnType<typeof deploy>>,
    calls: ExecutionInput['calls'],
  ) {
    const prepared = await account.prepareExecution({ chain, calls })
    const signed = await account.signExecution(prepared)
    let relayed: Hash | undefined
    orchestrator.respond(async ({ body }) => {
      expect(body.leg).toEqual({
        type: 'evm',
        chainId: `eip155:${chain.id}`,
        calls: [signed.call],
      })
      relayed = await wallet.sendTransaction({
        ...signed.call,
        gas: 3_000_000n,
      })
      expect(
        (await rpc.waitForTransactionReceipt({ hash: relayed })).status,
      ).toBe('success')
      return Response.json({ intentId: body.intentId }, { status: 201 })
    })
    const submitted = await account.submitExecution(signed)
    const receipt = await account.waitForExecution(submitted, {
      timeout: 10_000,
    })
    expect(receipt.transactionHash).toBe(relayed)
  }
  return { rpc, wallet, deploy, execute, sdk }
}

test('relays the submitted Nexus call and finds its execution on Base Sepolia', async () => {
  const { rpc, deploy, execute } = await setup()
  const owner = newOwner()
  const account = await deploy(owner)

  const weth = '0x4200000000000000000000000000000000000006'
  const data = encodeFunctionData({
    abi: erc20Abi,
    functionName: 'approve',
    args: [owner.address, 42n],
  })
  await execute(account, [{ to: weth, data }])
  expect(
    await rpc.readContract({
      address: weth,
      abi: erc20Abi,
      functionName: 'allowance',
      args: [account.getAddress('evm'), owner.address],
    }),
  ).toBe(42n)
})

test('enables and disables the passkey validator through sponsored Nexus calls', async () => {
  const { rpc, deploy, execute } = await setup()
  const account = await deploy(newOwner())
  const installed = () =>
    rpc.readContract({
      address: account.getAddress('evm'),
      abi: parseAbi([
        'function isModuleInstalled(uint256,address,bytes) view returns (bool)',
      ]),
      functionName: 'isModuleInstalled',
      args: [1n, WEBAUTHN_VALIDATOR_ADDRESS, '0x'],
    })
  const credential = {
    pubKey:
      '0x580a9af0569ad3905b26a703201b358aa0904236642ebe79b22a19d00d3737637d46f725a5427ae45a9569259bf67e1e16b187d7b3ad1ed70138c4f0409677d1',
    authenticatorId: 'test',
  } as const
  expect(await installed()).toBe(false)
  await execute(account, [passkeys.enable(credential)])
  expect(await installed()).toBe(true)
  await execute(account, [passkeys.disable()])
  expect(await installed()).toBe(false)
})

test('ERC-1271 rejects signatures for different accounts, content, owners or sessions', async () => {
  const { rpc, wallet, deploy, sdk } = await setup()
  const createSession = () =>
    toSession(
      {
        chain,
        owners: { type: 'ecdsa', accounts: [newOwner()] },
      },
      { useDevContracts: true },
    )
  const session = createSession()
  const otherSession = createSession()
  const accounts = [
    await deploy(newOwner(), true),
    await deploy(newOwner(), true),
  ] as const
  for (const account of accounts) {
    const details = await account.getSessionDetails([session])
    const prepared = await account.prepareExecution({
      chain,
      calls: [{ to: wallet.account.address }],
      grant: {
        session,
        enableData: {
          userSignature: await account.signEnableSession(details),
          hashesAndChainIds: details.hashesAndChainIds,
          sessionToEnableIndex: 0,
        },
      },
    })
    const signed = await account.signExecution(prepared)
    const hash = await wallet.sendTransaction({
      ...signed.call,
      gas: 5_000_000n,
    })
    expect((await rpc.waitForTransactionReceipt({ hash })).status).toBe(
      'success',
    )
    expect(await account.isSessionEnabled(session)).toBe(true)
  }
  await fc.assert(
    fc.asyncProperty(
      fc.boolean(),
      fc.boolean(),
      fc.string(),
      async (first, typed, value) => {
        const account = accounts[first ? 0 : 1]
        const other = accounts[first ? 1 : 0]
        const address = account.getAddress('evm')
        const typedData = (text: string) =>
          ({
            domain: { chainId: chain.id, verifyingContract: address },
            types: { Note: [{ name: 'text', type: 'string' }] },
            primaryType: 'Note',
            message: { text },
          }) as const
        const digest = (text: string) =>
          typed ? hashTypedData(typedData(text)) : hashMessage(text)
        const sign = (signer: typeof account, grant?: typeof session) => {
          const selection = grant && {
            type: 'session' as const,
            session: grant,
          }
          return typed
            ? signer.signTypedData(typedData(value), chain, selection)
            : signer.signMessage(value, chain, selection)
        }
        const hash = digest(value)
        const owner = await sign(account)
        const delegated = await sign(account, session)
        for (const signature of [owner, delegated]) {
          expect(await rpc.verifyHash({ address, hash, signature })).toBe(true)
          expect(
            await rpc.verifyHash({
              address,
              hash: digest(`${value}!`),
              signature,
            }),
          ).toBe(false)
          expect(
            await rpc.verifyHash({
              address: other.getAddress('evm'),
              hash,
              signature,
            }),
          ).toBe(false)
        }
        const wrongOwner = await sdk.createAccount({
          evm: {
            initData: { address },
            owners: { type: 'ecdsa', accounts: [newOwner()] },
            sessions: { enabled: true },
          },
        })
        expect(
          await rpc.verifyHash({
            address,
            hash,
            signature: await sign(wrongOwner),
          }),
        ).toBe(false)
        expect(
          await rpc.verifyHash({
            address,
            hash,
            signature: await sign(account, otherSession),
          }),
        ).toBe(false)
      },
    ),
    { ...propertyParameters({ numRuns: 16 }), endOnFailure: true },
  )
})
