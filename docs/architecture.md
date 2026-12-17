# Architecture

## Layering

Run `bun run check:architecture` to check dependency direction and cycles.

- Inject concrete clients at the API boundary. Queries and workflows depend
  on narrow ports and domain types.
- Pass resolved inputs into the core. Keep aggregate SDK configuration and
  published entry points out of internal imports.
- Sponsored execution and UserOperations may share signing, account adapters
  and validators. Neither workflow may import the other, and shared code must
  not depend on either workflow.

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
returns a `SolanaStandaloneAccount` for address access. An address-only EVM
receiver may accompany that facade.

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
