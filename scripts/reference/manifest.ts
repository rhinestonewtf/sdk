// Curated mapping from public SDK symbols to reference pages.
//
// This is the single source of truth for BOTH the symbol -> page mapping and the
// docs.json navigation tree. Leaves are symbols, keyed by (source, container,
// symbol) so that names that collide across subpaths (e.g. `enable` in ecdsa,
// passkeys, and mfa) resolve unambiguously.

export type SymbolEntry = {
  kind: 'symbol'
  symbol: string
  // Subpath export the symbol is reached through: '.', './actions/ecdsa', './evm', etc.
  // A container resolves in the module that exports it.
  source: string
  // Owning interface/class for instance methods.
  container?:
    | 'RhinestoneAccountBase'
    | 'ManagedEvmAccount'
    | 'ManagedSolanaAccount'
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

const accountMethod = (symbol: string, experimental = false): SymbolEntry => {
  const container =
    symbol === 'getAddress' ? 'RhinestoneAccountBase' : 'ManagedEvmAccount'
  return {
    kind: 'symbol',
    symbol,
    source: container === 'ManagedEvmAccount' ? './evm' : '.',
    container,
    callStyle: 'accountMethod',
    experimental,
  }
}

const solanaMethod = (symbol: string): SymbolEntry => ({
  kind: 'symbol',
  symbol,
  source: './solana',
  container: 'ManagedSolanaAccount',
  callStyle: 'accountMethod',
})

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
          accountMethod('isDeployed'),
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
        kind: 'group',
        group: 'Execution',
        items: [
          solanaMethod('prepareExecution'),
          solanaMethod('signExecution'),
          solanaMethod('submitExecution'),
          solanaMethod('waitForExecution'),
        ],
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
