// Curated mapping from public SDK symbols to reference pages.
//
// This is the single source of truth for BOTH the symbol -> page mapping and the
// docs.json navigation tree. Leaves are symbols, keyed by (source, container,
// symbol) so that names that collide across subpaths (e.g. `enable` in ecdsa,
// passkeys, and mfa) resolve unambiguously.
//
// Scope is intentionally the hot path: the RhinestoneSDK entry point, the
// account instance, actions, and the VM-specific helpers. Types, errors, jwt-server, and the
// /smart-sessions module are out of scope for now.

export type SymbolEntry = {
  kind: 'symbol'
  symbol: string
  // Subpath export the symbol is reached through: '.', './actions/ecdsa', './evm', etc.
  // A container resolves in the module that exports it.
  source: string
  // Owning interface/class for instance methods.
  container?:
    | 'RhinestoneAccountBase'
    | 'ManagedTransactionAccount'
    | 'ManagedEvmAccount'
    | 'SolanaStandaloneAccount'
    | 'RhinestoneSDK'
  // How the symbol is reached, for the Import/Usage section.
  callStyle:
    | 'function'
    | 'action'
    | 'constructor'
    | 'accountMethod'
    | 'sdkMethod'
  experimental?: boolean
  // Nav label / page title override (defaults to `symbol`).
  title?: string
}

export type Group = {
  kind: 'group'
  group: string
  experimental?: boolean
  items: Node[]
}

export type Node = Group | SymbolEntry

const transactionMethods = new Set([
  'prepareTransaction',
  'getTransactionMessages',
  'signTransaction',
  'assembleTransaction',
  'signAuthorizations',
  'submitTransaction',
])

const accountMethod = (symbol: string, experimental = false): SymbolEntry => {
  const container =
    symbol === 'getAddress'
      ? 'RhinestoneAccountBase'
      : transactionMethods.has(symbol)
        ? 'ManagedTransactionAccount'
        : 'ManagedEvmAccount'
  return {
    kind: 'symbol',
    symbol,
    source: container === 'ManagedEvmAccount' ? './evm' : '.',
    container,
    callStyle: 'accountMethod',
    experimental,
  }
}

const action = (
  symbol: string,
  source: string,
  experimental = false,
): SymbolEntry => ({
  kind: 'symbol',
  symbol,
  source,
  callStyle: 'action',
  experimental,
})

const evm = (symbol: string, experimental = false): SymbolEntry => ({
  kind: 'symbol',
  symbol,
  source: './evm',
  callStyle: 'function',
  experimental,
})

const hyperCore = (symbol: string): SymbolEntry => ({
  kind: 'symbol',
  symbol,
  source: './hypercore',
  callStyle: 'function',
})

export const manifest: Group[] = [
  {
    kind: 'group',
    group: 'RhinestoneSDK',
    items: [
      {
        kind: 'symbol',
        symbol: 'RhinestoneSDK',
        source: '.',
        callStyle: 'constructor',
        title: 'RhinestoneSDK',
      },
      {
        kind: 'symbol',
        symbol: 'createAccount',
        source: '.',
        container: 'RhinestoneSDK',
        callStyle: 'sdkMethod',
      },
      {
        kind: 'symbol',
        symbol: 'getIntentStatus',
        source: '.',
        container: 'RhinestoneSDK',
        callStyle: 'sdkMethod',
      },
      {
        kind: 'symbol',
        symbol: 'splitIntents',
        source: '.',
        container: 'RhinestoneSDK',
        callStyle: 'sdkMethod',
      },
      {
        kind: 'symbol',
        symbol: 'getAppFeeBalances',
        source: '.',
        container: 'RhinestoneSDK',
        callStyle: 'sdkMethod',
      },
      {
        kind: 'symbol',
        symbol: 'createSession',
        source: '.',
        container: 'RhinestoneSDK',
        callStyle: 'sdkMethod',
      },
      {
        kind: 'symbol',
        symbol: 'validateSession',
        source: '.',
        container: 'RhinestoneSDK',
        callStyle: 'sdkMethod',
      },
    ],
  },
  {
    kind: 'group',
    group: 'Account',
    items: [
      {
        kind: 'group',
        group: 'Deployment',
        items: [
          accountMethod('deploy'),
          {
            kind: 'symbol',
            symbol: 'deploy',
            source: './solana',
            container: 'SolanaStandaloneAccount',
            callStyle: 'accountMethod',
            title: 'deploy (Solana)',
          },
          accountMethod('isDeployed'),
          accountMethod('setup'),
          accountMethod('getInitData'),
          accountMethod('signEip7702InitData'),
        ],
      },
      {
        kind: 'group',
        group: 'Transactions',
        items: [
          accountMethod('prepareExecution'),
          accountMethod('signExecution'),
          accountMethod('submitExecution'),
          accountMethod('prepareTransaction'),
          accountMethod('getTransactionMessages'),
          accountMethod('signTransaction'),
          accountMethod('assembleTransaction'),
          accountMethod('signAuthorizations'),
          accountMethod('signIntent'),
          accountMethod('submitTransaction'),
        ],
      },
      {
        kind: 'group',
        group: 'User operations',
        items: [
          accountMethod('prepareUserOperation'),
          accountMethod('signUserOperation'),
          accountMethod('submitUserOperation'),
          accountMethod('sendUserOperation'),
        ],
      },
      {
        kind: 'group',
        group: 'Signing',
        items: [accountMethod('signMessage'), accountMethod('signTypedData')],
      },
      {
        kind: 'group',
        group: 'Execution',
        items: [accountMethod('waitForExecution')],
      },
      {
        kind: 'group',
        group: 'Reads',
        items: [
          accountMethod('getAddress'),
          accountMethod('getPortfolio'),
          accountMethod('getOwners'),
          accountMethod('getValidators'),
          accountMethod('getExecutors'),
        ],
      },
      {
        kind: 'group',
        group: 'Smart sessions',
        items: [
          accountMethod('getSessionDetails'),
          accountMethod('isSessionEnabled'),
          accountMethod('signEnableSession'),
        ],
      },
    ],
  },
  {
    kind: 'group',
    group: 'Actions',
    items: [
      {
        kind: 'group',
        group: 'ECDSA',
        items: [
          action('enable', './actions/ecdsa'),
          action('disable', './actions/ecdsa'),
          action('addOwner', './actions/ecdsa'),
          action('removeOwner', './actions/ecdsa'),
          action('changeThreshold', './actions/ecdsa'),
        ],
      },
      {
        kind: 'group',
        group: 'Passkeys',
        items: [
          action('enable', './actions/passkeys'),
          action('disable', './actions/passkeys'),
          action('addOwner', './actions/passkeys'),
          action('removeOwner', './actions/passkeys'),
          action('changeThreshold', './actions/passkeys'),
        ],
      },
      {
        kind: 'group',
        group: 'Recovery',
        items: [
          action('enable', './actions/recovery'),
          // These return an array of calls that must each be sent as its own
          // UserOperation, so they are plain functions rather than `action`s
          // wrapped in a single prepareTransaction `calls`.
          {
            kind: 'symbol',
            symbol: 'recoverEcdsaOwnership',
            source: './actions/recovery',
            callStyle: 'function',
          },
          {
            kind: 'symbol',
            symbol: 'recoverPasskeyOwnership',
            source: './actions/recovery',
            callStyle: 'function',
          },
        ],
      },
      {
        kind: 'group',
        group: 'MFA',
        items: [
          action('enable', './actions/mfa'),
          action('disable', './actions/mfa'),
          action('changeThreshold', './actions/mfa'),
          action('setSubValidator', './actions/mfa'),
          action('removeSubValidator', './actions/mfa'),
        ],
      },
      {
        kind: 'group',
        group: 'Modules',
        items: [
          action('installModule', './actions'),
          action('uninstallModule', './actions'),
          action('deploy', './actions'),
        ],
      },
      {
        kind: 'group',
        group: 'Smart sessions',
        items: [
          action('enable', './actions/smart-sessions'),
          action('disable', './actions/smart-sessions'),
          action('enableSession', './actions/smart-sessions'),
          action('disableSession', './actions/smart-sessions'),
        ],
      },
    ],
  },
  {
    kind: 'group',
    group: 'HyperCore',
    items: [
      hyperCore('getPerpMarket'),
      hyperCore('getPerpMarkets'),
      hyperCore('getPerpPosition'),
      hyperCore('getPerpPositions'),
    ],
  },
  {
    kind: 'group',
    group: 'Solana',
    items: [
      {
        kind: 'symbol',
        symbol: 'solanaAddress',
        source: './solana',
        callStyle: 'function',
      },
      {
        kind: 'symbol',
        symbol: 'createSolanaSwigId',
        source: './solana',
        callStyle: 'function',
      },
      {
        kind: 'symbol',
        symbol: 'addPasskey',
        source: './solana',
        callStyle: 'function',
      },
      {
        kind: 'symbol',
        symbol: 'removePasskey',
        source: './solana',
        callStyle: 'function',
      },
      {
        kind: 'symbol',
        symbol: 'addEcdsaKey',
        source: './solana',
        callStyle: 'function',
      },
      {
        kind: 'symbol',
        symbol: 'removeEcdsaKey',
        source: './solana',
        callStyle: 'function',
      },
      {
        kind: 'symbol',
        symbol: 'getAuthorityStatus',
        source: './solana',
        container: 'SolanaStandaloneAccount',
        callStyle: 'accountMethod',
      },
    ],
  },
  {
    kind: 'group',
    group: 'EVM',
    items: [
      evm('experimental_getV0InitData', true),
      evm('experimental_getRhinestoneInitData', true),
      evm('toViewOnlyAccount'),
    ],
  },
]
