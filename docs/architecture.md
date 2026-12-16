# Architecture

How the SDK is layered and how a transaction flows from an app call to an
onchain result. For the published API, see the generated [SDK
Reference](https://docs.rhinestone.dev); this doc is the internal map.

## System

```mermaid
graph TD
  App[Integrator app] --> SDK[api/sdk.ts · RhinestoneSDK]
  SDK --> Account[api/account.ts · RhinestoneAccount]
  Account --> Compose[api/compose.ts · composition root]

  Compose --> UserOps[transactions/user-operations/]
  Compose --> Direct[api/direct-signing.ts]

  UserOps --> Signing
  Direct --> Signing

  Accounts --> Modules[modules/<br/>validators · Smart Sessions]
  UserOps --> Bundler[clients/bundler/ + paymaster/]
  Compose --> Rpc[clients/rpc/]

  Orch -->|HTTP| API[(Rhinestone Orchestrator API)]
  OrchV2[clients/orchestrator-v2/] -->|HTTP| APIV2[(Orchestrator v2)]
```

## Layering

The rewrite is a pure core with an imperative shell. Dependencies flow one way,
enforced by `scripts/architecture/check.ts`:

- **`api/`** — the composition root and public facade. `sdk.ts` (`RhinestoneSDK`)
  and `account.ts` (`RhinestoneAccount`) are the entry points; `compose.ts`
  wires concrete clients into the workflows; `queries/` holds the small
  portfolio and app-fee reads. Only `api/` may import concrete clients.
- **`config/`** — public config types (`config/account.ts`) and resolution
  (`resolve.ts`) from the public config into the narrow invocation context the
  internals consume. Internals never take the aggregate `RhinestoneConfig`.
- **`chains/`, `calls/`** — the universally-importable base: chain catalog,
  CAIP-2, tokens, non-EVM descriptors, and call resolution.
- **`accounts/`** — account adapters (Safe, Kernel, Nexus, Startale, HCA, EOA).
  Each maps resolved config to that account's init data, module layout, and
  signature envelope. The registry selects the adapter by kind.
- **`modules/`** — module planning and validators (ECDSA, weighted Quorum
  Signer, ENS, WebAuthn, multi-factor, K1, social recovery), including the Smart
  Sessions subsystem (`modules/validators/smart-sessions/`).
- **`signing/`** — the signing pipeline: signing plans, signer invocation,
  protocol codecs (ERC-6492/7739), and intent-plan assembly.
- **`clients/`** — ports and adapters for the orchestrator, RPC, bundler, and
  paymaster. Domain and workflow code imports only the stable `port.ts`,
  `types.ts`, `errors.ts`, and `public.ts` boundaries; concrete clients are
  injected at `api/compose.ts`.
- **`hypercore/`** — the Hyperliquid half of a HyperCore transaction.
  `resolve.ts` turns the declarative `hyperCore.openPerp` / `hyperCore.closePerp`
  on a transaction into the concrete action the orchestrator quotes against;
  `orders.ts` is the pure order arithmetic it calls, and `market.ts` the reads it
  needs. Those reads are the only place the SDK talks to a service other than
  Rhinestone's own; they take an injectable `fetch` (the `hyperliquid` SDK config
  block) rather than a composed client because nothing else in the SDK depends on
  them. `index.ts` publishes only the reads, at
  `@rhinestone/sdk/hypercore`.
- **`solana/`, `evm/`** — the VM-specific published barrels. `solana/`
  re-exports the Solana helpers, cluster descriptors and `Solana*` types;
  `evm/` the EVM init-data and wallet helpers, validator addresses and `Evm*`
  account types. The root `index.ts` keeps only VM-neutral surface.
- **`actions/`, `errors/`, `smart-sessions/`, `jwt-server/`** —
  published subpath surfaces. `actions/` are standalone builders; the rest are
  compatibility barrels re-exporting owning symbols, except `jwt-server/`, a
  separate server-side bounded context with an optional `jose` peer.

## Authentication boundary

SDK construction requires nested `auth`: API keys use
`auth: { mode: 'apiKey', apiKey }`; JWT providers and bundler/paymaster service
keys are unchanged. Config resolution and compatibility materialization reject
any top-level `apiKey`, including empty, undefined and inherited keys, rather
than letting legacy credentials override or disappear beside current auth.

## Cross-VM account boundary

The public account configuration is composite: EVM and Solana entries are
independent managed or address-only branches. `api/accounts.ts` validates and
shallow-freezes that outer boundary, then passes only a managed EVM branch into
the existing resolution and adapter stack. Receiver-only handles bypass account
resolution and expose only native address access. A managed Solana account
without managed EVM capabilities bypasses it too: `createSolanaAccountFacade`
returns a `SolanaStandaloneAccount`, typed with only what it supports (no
assembly, authorizations, owner signing or submission options). An address-only
EVM receiver may accompany that facade for address access and delivery defaults.

## Smart Sessions

`api/queries/session.ts` supplies RPC and the served settlement catalog to the
pure compiler. `sdk.createSession` checks UniversalActionPolicy copies against
canonical bytecode, then loads `/chains` for wrapped-native and settlement
addresses. `sdk.validateSession` follows the same reads, collecting stable
refusal codes, warnings, access and coverage; transport failures still throw.
Standalone `/smart-sessions` `toSession` and `validateSession` take optional
`settlement` and `wrappedNativeToken` inputs and never perform those reads.
A shared definition guard rejects any present `claimPolicies` key before online
RPC/catalog reads or offline compilation; validation returns the stable
`REMOVED_CLAIM_POLICIES_INPUT` refusal. This includes empty and undefined keys.
New definitions use `crossChainPermits`; arbitrary custom-arbiter definition
inputs have no replacement.

Compiled `Session.claimPolicies` is distinct: preserve it for settlement signing
and restore resolved artifacts directly into enable/disable/sign APIs. The
on-chain Compact claim slot remains empty for newly compiled sessions; claim
gates are installed on the ERC-1271 list. Low-level encoders and historical
resolved metadata remain supported. Never feed a stored artifact back into
`createSession`, `toSession` or definition validation.

Scoped cross-chain permits default to all enforceable layers; explicit lists
refuse unsupported layers, while `all` reports dropped layers. Open fallback
is explicit (`intentExecution` or `sudo`), not a way to recover failed scope.
Persist resolved sessions: catalog/time/default changes can change permission
identity, and creating a new identity does not migrate an existing grant.

Reusable `maxAmount` is a lifetime approval/value budget on counted paths,
not a bound on existing allowances or arbitrary actions. Reusable LZ/OFT
`maxNativeFee` is a lifetime native-fee budget of the same kind, and reusable
LZ/OFT require both it and `maxAmount` (refused as LAYER_REQUIRES_ONE_TIME_USE
otherwise), so neither the fees nor the token can cycle without bound. Account and
standalone `getSessionDetails` read nonce and enabled state in one multicall for
a budgeted session and refuse already-enabled sessions unless `allowBudgetReset`
is true, which resets both budgets.
Read failure stays closed; ordinary sessions retain nonce-only reads. Pass the
resulting details to `signEnableSession`; do not rebuild an authorized session.

## Execution paths

### Sponsored execution path

Same-chain sponsored calls are signed locally without a quote:
`prepareExecution` → `signExecution` → `submitExecution` → `waitForExecution`.
Submission accepts only this account's unchanged `signExecution` result,
records the latest block and posts the call to orchestrator-v2 as a single EVM
leg. Only development has an orchestrator-v2 host; production is refused before
any request.

Waiting scans `IntentExecuted(account, nonce)` from the executor through the
SDK's RPC provider, in 1000-block ranges from the recorded block to the latest
head. The event has no indexed fields, so logs are decoded and matched on
emitter, account and nonce. Success is reported from the latest head. Expiry is
reported only once the finalized head's timestamp is past the signed expiry and
a complete scan from the recorded block through the latest head found no
event: any execution would then sit in a final block inside the scan, so
expiry is final and safe to re-sign. Finalized lags 16–20 minutes on L2s, so
with the 3-minute default timeout a dropped execution usually ends in
`WaitForExecutionTimeoutError`; callers who need a definitive answer pass a
longer `timeout`.

The SDK never re-signs on its own. After `submission_failed` or a request
timeout the intent may still execute, and resending its ID only conflicts.
With `replace`, `submitExecution` waits under the same rule, for at most an
hour, then calls `replace` once and submits its result: a new intent ID on the
same chain for the same account. Everything else is surfaced unchanged.

### User-operation path

ERC-4337 path for direct bundler execution:
`prepareUserOperation` → `signUserOperation` → `submitUserOperation`, or
`sendUserOperation` to do all three in one call. Returns a UserOp hash;
`waitForExecution` resolves the receipt.

This is also the only path that accepts `signers: { type: 'guardians' }`. The
social recovery validator reverts on ERC-1271 and never validates intents, so
`api/signer-selection.ts` rejects guardians everywhere else. Selecting it
switches the validator used to derive the UserOp nonce key, which is how the
account routes verification to the recovery module instead of the owner. It
authorizes a single `execute` per UserOperation, so the calls from
`actions/recovery` must be submitted one at a time.

## External integrations

| System                  | Purpose                                   | Interface                    |
| ----------------------- | ----------------------------------------- | ---------------------------- |
| Orchestrator v2         | Intent submission (`POST /intents`)       | HTTP (`clients/orchestrator-v2/`) |
| Bundler / paymaster / RPC | ERC-4337 preparation and submission     | `clients/bundler/`, `clients/paymaster/`, `clients/rpc/` (viem peer) |
| JWT backend             | Mints short-lived auth tokens (JWT mode)  | `jwt-server/`                |
| Hyperliquid `info`      | Perp market metadata and open positions   | HTTP (`hypercore/market.ts`) |

Orchestrator v2 stores an intent before forwarding it. A failed submission
can still execute, so a replacement needs proof that the signed operation
expired without executing.
