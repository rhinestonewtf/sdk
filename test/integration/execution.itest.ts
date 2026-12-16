import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import {
  createPublicClient,
  createTestClient,
  createWalletClient,
  encodeFunctionData,
  erc20Abi,
  type Hash,
  http,
  parseEther,
} from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { baseSepolia as chain } from 'viem/chains'
import { expect, test, vi } from 'vitest'
import { RhinestoneSDK } from '../../src'
import { createFakeOrchestratorV2 } from '../fakes/orchestrator-v2'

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

test('relays the submitted Nexus call and finds its execution on Base Sepolia', async ({
  onTestFinished,
}) => {
  const anvil = fork()
  onTestFinished(() => {
    vi.unstubAllGlobals()
    anvil.stop()
  })
  const url = await anvil.ready
  const transport = http(url)
  const rpc = createPublicClient({ chain, transport })
  const relayer = privateKeyToAccount(generatePrivateKey())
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
  const owner = privateKeyToAccount(generatePrivateKey())
  const account = await sdk.createAccount({
    evm: { owners: { type: 'ecdsa', accounts: [owner] } },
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

  const weth = '0x4200000000000000000000000000000000000006'
  const data = encodeFunctionData({
    abi: erc20Abi,
    functionName: 'approve',
    args: [owner.address, 42n],
  })
  const prepared = await account.prepareExecution({
    chain,
    calls: [{ to: weth, data }],
  })
  const signed = await account.signExecution(prepared)
  let relayed: Hash | undefined
  orchestrator.respond(async ({ body }) => {
    expect(body.leg).toEqual({
      type: 'evm',
      chainId: `eip155:${chain.id}`,
      calls: [signed.call],
    })
    relayed = await wallet.sendTransaction({ ...signed.call, gas: 3_000_000n })
    expect(
      (await rpc.waitForTransactionReceipt({ hash: relayed })).status,
    ).toBe('success')
    return Response.json({ intentId: body.intentId }, { status: 201 })
  })
  const submitted = await account.submitExecution(signed)
  const receipt = await account.waitForExecution(submitted, { timeout: 10_000 })
  expect(receipt.transactionHash).toBe(relayed)
  expect(
    await rpc.readContract({
      address: weth,
      abi: erc20Abi,
      functionName: 'allowance',
      args: [account.getAddress('evm'), owner.address],
    }),
  ).toBe(42n)
})
