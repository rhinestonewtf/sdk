import { readFile } from 'node:fs/promises'

const mode = process.argv[2]
const manifest = JSON.parse(
  await readFile(
    new URL('./node_modules/@rhinestone/sdk/package.json', import.meta.url),
  ),
)

// v2 baselines ship the EVM helpers as `/utils`; v3 renames it to `/evm`.
const evmSpecifier = `${manifest.name}${'./evm' in manifest.exports ? '/evm' : '/utils'}`

const packageSpecifier = (entrypoint) =>
  entrypoint === '.' ? manifest.name : `${manifest.name}${entrypoint.slice(1)}`

if (mode === 'exports') {
  const exports = {}
  for (const entrypoint of Object.keys(manifest.exports)) {
    const module = await import(packageSpecifier(entrypoint))
    exports[entrypoint] = Object.keys(module).sort()
  }
  process.stdout.write(JSON.stringify(exports))
} else if (mode === 'root') {
  const module = await import(manifest.name)
  process.stdout.write(JSON.stringify(Object.keys(module).sort()))
} else if (mode === 'jwt-server') {
  try {
    const module = await import(`${manifest.name}/jwt-server`)
    process.stdout.write(
      JSON.stringify({ ok: true, exports: Object.keys(module).sort() }),
    )
  } catch (error) {
    process.stdout.write(
      JSON.stringify({
        ok: false,
        code: error?.code,
        name: error?.name,
        message: error?.message,
      }),
    )
  }
} else if (mode === 'error-identity') {
  const [{ OwnersFieldRequiredError }, { experimental_getRhinestoneInitData }] =
    await Promise.all([import(`${manifest.name}/errors`), import(evmSpecifier)])

  try {
    experimental_getRhinestoneInitData({ account: { type: 'safe' } })
    process.stdout.write(JSON.stringify({ threw: false }))
  } catch (error) {
    process.stdout.write(
      JSON.stringify({
        threw: true,
        strictConstructorIdentity:
          error.constructor === OwnersFieldRequiredError,
        instanceOfPublicConstructor: error instanceof OwnersFieldRequiredError,
        name: error.name,
        message: error.message,
      }),
    )
  }
} else if (mode === 'sdk-version') {
  const { encodeFunctionResult, multicall3Abi, toHex } = await import('viem')
  const { privateKeyToAccount } = await import('viem/accounts')
  const { baseSepolia } = await import('viem/chains')
  const rpc = 'https://rpc.invalid/'
  const responses = {
    eth_chainId: toHex(baseSepolia.id),
    eth_getCode: '0x6000',
    eth_call: encodeFunctionResult({
      abi: multicall3Abi,
      functionName: 'aggregate3',
      result: [{ success: true, returnData: toHex(1n, { size: 32 }) }],
    }),
    eth_getBlockByNumber: { number: '0x1', timestamp: '0x1' },
  }
  let header
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body)
    if (String(url) === rpc) {
      const { id, method } = body
      if (!Object.hasOwn(responses, method))
        throw new Error(`Unexpected RPC: ${method}`)
      return Response.json({ jsonrpc: '2.0', id, result: responses[method] })
    }
    if (new URL(url).pathname !== '/intents' || init.method !== 'POST') {
      throw new Error(`Unexpected SDK request: ${url}`)
    }
    header = new Headers(init.headers).get('x-sdk-version')
    return Response.json({ intentId: body.intentId }, { status: 201 })
  }
  const { RhinestoneSDK } = await import(manifest.name)
  const sdk = new RhinestoneSDK({
    auth: { mode: 'apiKey', apiKey: 'version-probe' },
    useDevContracts: true,
    provider: { type: 'custom', urls: { [baseSepolia.id]: rpc } },
  })
  const owner = privateKeyToAccount(`0x${'11'.repeat(32)}`)
  const account = await sdk.createAccount({
    evm: { owners: { type: 'ecdsa', accounts: [owner] } },
  })
  const prepared = await account.prepareExecution({
    chain: baseSepolia,
    calls: [{ to: owner.address, data: '0x1234' }],
  })
  await account.submitExecution(await account.signExecution(prepared))
  if (!header) throw new Error('SDK made no versioned request')
  process.stdout.write(JSON.stringify(header))
} else if (mode === 'compatibility-values') {
  const { privateKeyToAccount } = await import('viem/accounts')
  const { experimental_getModuleSetup, experimental_getRhinestoneInitData } =
    await import(evmSpecifier)
  const address = '0x0000000000000000000000000000000000000001'
  const addressOnlyInitData = experimental_getRhinestoneInitData({
    account: { type: 'safe' },
    initData: { address },
  })
  const setup = experimental_getModuleSetup({
    account: { type: 'safe' },
    owners: {
      type: 'ecdsa',
      accounts: [privateKeyToAccount(`0x${'11'.repeat(32)}`)],
    },
  })
  process.stdout.write(
    JSON.stringify({
      addressOnlyInitData,
      moduleKeys: Object.keys(setup.validators[0]).sort(),
    }),
  )
} else {
  throw new Error(`Unknown runtime probe mode: ${mode}`)
}
