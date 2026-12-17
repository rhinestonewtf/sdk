# Architecture

## Layering

Run `bun run check:architecture` to check dependency direction and cycles.

- Inject concrete clients at the API boundary. Workflows depend
  on narrow ports and domain types.
- Pass resolved inputs into the core. Keep aggregate SDK configuration and
  published entry points out of internal imports.

## Authentication boundary

SDK construction requires nested `auth`: API keys use
`auth: { mode: 'apiKey', apiKey }`. Config resolution and compatibility materialization reject
any top-level `apiKey`, including empty, undefined and inherited keys, rather
than letting legacy credentials override or disappear beside current auth.

## Cross-VM account boundary

The public account configuration is composite: EVM and Solana entries are
independent managed or address-only branches. `api/accounts.ts` captures the
configuration and exposes EVM workflows for a managed EVM entry and Swig
execution for a managed Solana entry. `api/solana.ts` routes each execution
step by its input or handle, so an account managing both VMs uses one
`prepareExecution` → `signExecution` → `submitExecution` → `waitForExecution`
flow. Address-only handles expose only `getAddress`.

`config/solana.ts` resolves a receiver or a Swig offline. `config.solana.swig`
holds the state account; `getAddress('solana')` returns its wallet. For an
explicit Swig, reject known owner-derived and EVM-paired wallets in the state
account field. This prevents deriving an inaccessible wallet from a wallet.

## Smart Sessions

`toSession` and `validateSession` from `/smart-sessions` compile definitions
without network reads. Supply `settlement` and `wrappedNativeToken` as needed.
Verify policy copies against canonical bytecode before using them. Any present
`claimPolicies` key fails before compilation; validation returns the stable
`REMOVED_CLAIM_POLICIES_INPUT` refusal. This includes empty and undefined keys.
New definitions use `crossChainPermits`; arbitrary custom-arbiter definition
inputs have no replacement.

Compiled `Session.claimPolicies` is distinct: preserve it for settlement signing
and restore resolved artifacts directly into enable/disable/sign APIs. The
on-chain Compact claim slot remains empty for newly compiled sessions; claim
gates are installed on the ERC-1271 list. Low-level encoders and historical
resolved metadata remain supported. Never feed a stored artifact back into
`toSession` or definition validation.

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

The SDK never re-signs on its own. After `submission_failed`, `intent_changed`
or a request timeout the intent may still execute, and resending its ID only
conflicts.
With `replace`, `submitExecution` waits under the same rule, for at most an
hour, then calls `replace` once and submits its result: a new intent ID on the
same chain for the same account. Everything else is surfaced unchanged.

### Solana execution path

A managed Solana account runs instructions through its Swig's `sign_v2`
instruction. `accounts/solana/sign.ts` builds it natively, and its tests match
`@swig-wallet/lib` byte for byte. Preparation reads the Swig and finds the role
its owner signs for. Signing reads the confirmed slot and the role's counter and
commits to both: the program accepts the signature for 60 slots and only with
the counter one past the stored one. A secp256k1 owner signs the digest's hex
text as an EIP-191 message; a passkey signs the digest as its WebAuthn
challenge, verified by the secp256r1 precompile instruction placed first.
Submission posts the instructions as an SVM leg whose `validUntil` carries the
last valid slot.

Waiting reads the role's counter through the cluster's public RPC. Once the
counter reaches the signed one, it scans the Swig's transactions back to the
signed slot for the exact `sign_v2` data. Expiry is final once a finalized slot
passes the last valid slot with the counter unconsumed or consumed by another
payload.

## External integrations

| System                  | Purpose                                   | Interface                    |
| ----------------------- | ----------------------------------------- | ---------------------------- |
| Orchestrator v2         | Intent submission (`POST /intents`)       | HTTP (`clients/orchestrator-v2/`) |
| RPC | Account state and execution logs | `clients/rpc/` (viem peer) |
| Solana RPC | Slots, Swig state and Swig transactions | `clients/solana/` (JSON-RPC over `fetch`) |

Orchestrator v2 stores an intent before forwarding it. A failed submission
can still execute, so a replacement needs proof that the signed operation
expired without executing.
