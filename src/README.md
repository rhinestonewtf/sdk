# Rhinestone SDK v4

SDK v4 is for internal development with orchestrator-v2. Use it to sign and submit sponsored calls on a single EVM chain. Builds are private to Rhinestone organization members. Never publish v4 to npm or promote it to `release`.

## Install a development build

Each push to `v4` publishes a private `@rhinestonewtf/sdk` build to GitHub Packages. Copy the exact version from the [Dev package](https://github.com/rhinestonewtf/sdk/actions/workflows/dev-package.yaml) run summary.

Map the scope in your project's `.npmrc`:

```ini
@rhinestonewtf:registry=https://npm.pkg.github.com
```

Add the token reference to `~/.npmrc`:

```ini
//npm.pkg.github.com/:_authToken=${GITHUB_PACKAGES_TOKEN}
```

Set `GITHUB_PACKAGES_TOKEN` to a token with `read:packages`. The alias keeps v4 alongside v3:

```sh
bun add viem '@rhinestone/sdk-v4@npm:@rhinestonewtf/sdk@<version>'
```

To test unpublished changes, run `bun run pack:dev` on a `v4` checkout and install the tarball from `.artifacts/`.

## Execute a call on Base Sepolia

Use the owner of an existing Nexus account with IntentExecutor installed. A delegated EIP-7702 account must already point to the configured Nexus implementation. Calls must have zero native value.

```ts
import { RhinestoneSDK } from '@rhinestone/sdk-v4'
import { type Account, type Address, type Hex } from 'viem'
import { baseSepolia } from 'viem/chains'

async function execute(apiKey: string, owner: Account, to: Address, data: Hex) {
  const sdk = new RhinestoneSDK({
    auth: { mode: 'apiKey', apiKey },
    useDevContracts: true,
    provider: { type: 'custom', urls: { [baseSepolia.id]: 'https://sepolia.base.org' } },
  })
  const account = await sdk.createAccount({
    evm: { owners: { type: 'ecdsa', accounts: [owner] } },
  })
  const prepared = await account.prepareExecution({
    chain: baseSepolia,
    calls: [{ to, data }],
  })
  const signed = await account.signExecution(prepared)
  const submitted = await account.submitExecution(signed)
  const { transactionHash } = await account.waitForExecution(submitted)
  return transactionHash
}
```

You can mix direct calls with action builders, for example `calls: [passkeys.enable(credential), { to, data }]` with `import * as passkeys from '@rhinestone/sdk-v4/actions/passkeys'`. Preparation resolves actions once in order. The batch must yield at least one call.

Keep the same account instance for all four steps. `submitExecution` is available only in development. To relay the call yourself, use `signed.call`.

`waitForExecution` reads `IntentExecuted` logs through your RPC provider. A timeout does not prove the execution expired. Wait again with the same handle or a longer `timeout` in milliseconds. Only `ExecutionExpiredError` confirms finalized expiry with no matching event.

## Migrating from v3

Replace `prepareTransaction`, `signTransaction` and `submitTransaction` with the flow above. The SDK no longer requests quotes or polls intent status. Cross-chain transfers, Solana transactions, and account `deploy` and `setup` have no equivalent in this build. To deploy externally, send `factoryData` to `factory` from `account.getInitData()` before preparing an execution.

Run `bun run test:integration` with Anvil installed to verify execution on a local Base Sepolia fork.
