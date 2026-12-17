import type { BuildOptions } from 'esbuild'

const viem = ['viem', 'viem/*']
const packageRoot = process.env.SDK_SIZE_PACKAGE_ROOT ?? './src/dist/src'

const limits = [
  {
    name: '@rhinestone/sdk',
    path: `${packageRoot}/index.js`,
    limit: '109.7 kB',
    import: '*',
    ignore: viem,
  },
  {
    name: '@rhinestone/sdk/actions',
    path: `${packageRoot}/actions/index.js`,
    limit: '25 kB',
    import: '*',
    ignore: viem,
  },
  {
    name: '@rhinestone/sdk/actions/ecdsa',
    path: `${packageRoot}/actions/ecdsa.js`,
    limit: '25 kB',
    import: '*',
    ignore: viem,
  },
  {
    name: '@rhinestone/sdk/actions/mfa',
    path: `${packageRoot}/actions/mfa.js`,
    limit: '25 kB',
    import: '*',
    ignore: viem,
  },
  {
    name: '@rhinestone/sdk/actions/passkeys',
    path: `${packageRoot}/actions/passkeys.js`,
    limit: '25 kB',
    import: '*',
    ignore: viem,
  },
  {
    name: '@rhinestone/sdk/actions/recovery',
    path: `${packageRoot}/actions/recovery.js`,
    limit: '25 kB',
    import: '*',
    ignore: viem,
  },
  {
    name: '@rhinestone/sdk/signing/passkeys',
    path: `${packageRoot}/signing/passkeys.js`,
    limit: '1 kB',
    import: '*',
    ignore: viem,
  },
  {
    name: '@rhinestone/sdk/signing/quorum',
    path: `${packageRoot}/signing/quorum.js`,
    limit: '2 kB',
    import: '*',
    ignore: viem,
  },
  {
    name: '@rhinestone/sdk/actions/smart-sessions',
    path: `${packageRoot}/actions/smart-sessions.js`,
    limit: '27 kB',
    import: '*',
    ignore: viem,
  },
  {
    name: '@rhinestone/sdk/hypercore',
    path: `${packageRoot}/hypercore/index.js`,
    limit: '2 kB',
    import: '*',
    ignore: viem,
  },
  {
    name: '@rhinestone/sdk/errors',
    path: `${packageRoot}/errors/index.js`,
    limit: '20 kB',
    import: '*',
    ignore: viem,
  },
  {
    name: '@rhinestone/sdk/evm',
    path: `${packageRoot}/evm/index.js`,
    limit: '25 kB',
    import: '*',
    ignore: viem,
  },
  {
    name: '@rhinestone/sdk/solana',
    path: `${packageRoot}/solana/index.js`,
    // Address validation and Swig id derivation carry base58 and Ed25519.
    limit: '12 kB',
    import: '*',
    ignore: viem,
  },
  {
    name: '@rhinestone/sdk/smart-sessions',
    path: `${packageRoot}/smart-sessions/index.js`,
    // Full settlement policies and validation measure 34.04 kB with the
    // redeployed TychoRouterV3 addresses.
    limit: '34.1 kB',
    import: '*',
    ignore: viem,
  },
  {
    name: '@rhinestone/sdk/jwt-server',
    path: `${packageRoot}/jwt-server/index.js`,
    // Unchanged v3 baseline is 2.23 kB, including optional-peer diagnostics.
    limit: '2.3 kB',
    import: '*',
    ignore: ['jose', 'jose/*', ...viem],
    modifyEsbuildConfig: (config: BuildOptions): BuildOptions => ({
      ...config,
      format: 'esm',
      platform: 'node',
    }),
  },
]

const selectedEntry = process.env.SDK_SIZE_ENTRY
const selectedLimits = selectedEntry
  ? limits.filter(({ name }) => name === selectedEntry)
  : limits

if (selectedEntry && selectedLimits.length === 0) {
  throw new Error(`Unknown SDK_SIZE_ENTRY: ${selectedEntry}`)
}

export default selectedLimits
