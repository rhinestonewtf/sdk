# Testing

## Layers

| Layer              | Files                                 | Runs against                       | Command                      |
| ------------------ | ------------------------------------- | ---------------------------------- | ---------------------------- |
| Unit and vectors   | `src/**/*.test.ts`, `test/vectors/**` | Local code and deterministic fakes | `bun run test`               |
| Execution fork     | `test/integration/**/*.itest.ts`      | Base Sepolia contracts on Anvil     | `bun run test:integration`   |
| Pure-core coverage | Rewritten core and pure adapters      | V8 coverage with scoped thresholds | `bun run test:coverage:pure` |
| Architecture       | Production imports                    | Dependency, cycle, and host-independence rules | `bun run check:architecture` |
| Typecheck           | Source, unit tests, and test harnesses | TypeScript                         | `bun run typecheck`          |
| Public types        | `test/types/**`                       | Consumer-facing compile fixtures   | `bun run test:types`         |
| Reference examples | Generated SDK Reference Usage blocks   | Packed public package               | `bun run test:reference`     |
| Package contract   | `test/contract/**/*.ctest.ts`         | Packed release and current packages | `bun run test:contract`      |

Unit tests live next to the source they cover. Vectors under `test/vectors/`
pin exact addresses, hashes, and init data for shipped code. The main
`bun run typecheck` command covers production source and colocated unit tests. Public type fixtures
run separately through `tsconfig.type-tests.json`. Run one unit file with
`bun run test -- path/to/file.test.ts`.

In sponsored execution tests, advance the clock and the two chain heads
independently. A timeout cannot prove expiry. A reorg can move a fill into
an already scanned block, so replacement requires a full rescan after finality.

The pure-core gate requires 95% statements, lines, and functions and 90%
branches. Contract-only files are excluded. The architecture check rejects
forbidden layer edges, concrete-client imports, published-barrel imports, and
cycles.

## Execution fork

Run `bun run test:integration` with Anvil on `PATH` (CI uses Foundry v1.7.1).
Anvil forks Base Sepolia over its public RPC with the Prague hardfork.
The relay test checks the transaction hash and WETH allowance after a signed
Nexus call. The ERC-1271 property test enables the same session on two Nexus
accounts and checks message and typed-data signatures against each account's
contract. Only the `POST /intents` response is simulated. All accounts are
disposable and need no testnet funds or API key.

## Reference examples

`bun run test:reference` builds the SDK, regenerates the reference into an
isolated scratch directory, packs `src/`, and type-checks every rendered
TypeScript Usage block against that package. CI reports the page and compiled
block counts.
The manifest and context registry must match exactly; malformed fences,
non-public imports, casts, suppressions, missing auth, legacy fields, missing
exports, and unavailable account capabilities fail the gate.

All fixtures, inferred contracts, and negative probes are type-checked in one
compiler pass, in a separate `bun --smol` worker. SDK and dependency
declarations stay checked (`skipLibCheck: false`); only TypeScript's bundled
`lib.*.d.ts` are skipped. Build, TypeDoc, render, and compile each run as their
own process group under an RSS budget (default 2048 MiB, override with
`SDK_REF_MAX_RSS_MIB`); a step over budget is killed and the gate fails with
"exceeded the … memory budget". One run per host holds
`$TMPDIR/rhinestone-sdk-test-reference.lock`; others wait up to 15 minutes, then
fail as incomplete.

A run counts as passed only with exit 0, a final `Reference examples passed: …`
line, and `report.json` `status: "passed"`. The report starts as `incomplete`,
so a killed run never looks green; missing output is a failure. The success
line and the report's `steps` record each step's peak RSS.

## Address derivation vectors

`test/vectors/accounts/` guards the promise that a configuration always derives
the same account address — an address change orphans already deployed accounts,
so it must never happen by accident.

`matrix.ts` enumerates one case per address-affecting axis: every account type
with every owner type, account variants (adapter, version, salt, nonce, custom
factory), owner variants (multi-owner, thresholds, module overrides,
multi-factor, ENS, ENS owner expiry), sessions, recovery, custom modules, caller-pinned init data,
EOA and EIP-7702 accounts, and the legacy v0 reconstruction path. Each case pins
`address`, `factory`, and the `factoryData` hash in `account-deployment.json`;
cases that only pass an address through pin the address alone. Both derivation
drivers run — the public API (`createAccount`) and the adapter deployment plan —
and the suite also asserts that the matrix and the baseline cover exactly the
same case ids, so coverage cannot shrink silently. `useDevContracts`
configurations are excluded: dev module addresses are redeployable and not part
of the compatibility promise.

Baseline values are calibrated against the published release recorded in
`source`. A case whose value deliberately differs from that release carries a
`deliberateChange` note naming the release sha and the reason.

To record a deliberate change, run `bun run vectors:generate` — it rewrites the
baseline from the current checkout, carries over `source` and existing
`deliberateChange` notes, and prints the cases whose values moved. Add a
`deliberateChange` note for each of them and a changeset describing the change.
To recalibrate against another ref, add a worktree of it, symlink
`node_modules`, copy `test/vectors/accounts/{matrix,derive}.ts`,
`test/consts.ts` and `scripts/vectors/generate.ts` into it, and run the
generator there with `SDK_VECTORS_OUT` pointing at this checkout's baseline.

## Derivation invariants

`test/vectors/accounts/invariants.test.ts` guards the *shape* of the same
promise with generated configurations (fast-check): which caller-visible
differences must never move a derived address, and which must.

Invariant: the order owners, recovery guardians, multi-factor factor members, and
the credentials of a passkey factor are listed in; reordering modules across
kinds while each kind keeps its relative order; spelling out a default
(`threshold: 1`, `sessions: { enabled: false }`, `modules: []`); address and
passkey public key casing and the uncompressed point prefix; the chain the
address is requested for and whether the account is deployed; repeated derivation, derivation order across accounts, and host
collation. Derivation never mutates the caller's configuration.

Sensitive by design, and asserted as such: owner set membership, threshold,
account type, version, salt, nonce, sessions, recovery, installed modules, the
order of modules of the same kind, and the order of multi-factor factors.

Documented exceptions, also asserted so they cannot drift: ENS-HCA accounts
derive from their lowest-sorted ENS owner alone, so configurations sharing that
owner share an address; EOA, EIP-7702, and caller-pinned `initData` pass an
address through; the legacy v0 factory args keep their owner-order sensitivity,
and the `address` `experimental_getV0InitData` reports comes from the current
derivation path rather than from those factory args, so the two describe
different accounts (reconstruction is unaffected — passing the result back as
`initData` re-derives the address from `factoryData`).

Properties run on a fixed seed so a counterexample reproduces on any host.
`SDK_PROPERTY_SEED` and `SDK_PROPERTY_RUNS` override the seed and run count for
exploration — never commit a configuration that depends on them.

## Smart Session parity

Compiler suites live in `src/modules/validators/smart-sessions/`: settlement
selection/coverage, scoped vs open access, time windows, once burns, lifetime
caps and installed-policy semantics. Facade coverage in `src/api/compose.test.ts`
checks online reads/refusal order, UAP-copy verification and coherent budget
reset consent. `src/smart-sessions/index.test.ts` checks supplied offline catalog
options without network dependencies.

`src/api/removed-inputs.test.ts` exercises public online and offline entrypoints
with widened objects, present undefined/empty keys and inherited keys. Spies
prove no catalog, RPC, fetch, token-provider or signing effects precede refusal.
`test/types/removed-inputs.ts` and the packed current-consumer fixture reject the
removed auth shorthand and raw claim definitions.
Historical claim artifacts under `test/utils/persisted-*-claims.json` and
`persisted-claim-sessions.json` retain encoding/identity probes; low-level
policy tests retain raw guardrail coverage without a public raw constructor.
Standard-permit replacements have separate identity pins rather than rewriting
historical ones. See [migration guidance](session-migration.md).

Run focused deterministic coverage with:

```bash
bun run test -- --run src/api src/smart-sessions
```

The reference example gate remains CI-only; do not run it locally or reproduce
its steps manually. A compiler or fork pass does not verify served testnet
catalog support, deployed bytecode or end-to-end settlement.

## Package contract

`bun run test:contract` builds and packs the exact release baseline and the
current worktree, then stages isolated consumer projects against both tarballs.
Set `SDK_CONTRACT_BASE_SHA` to the comparison commit; CI pins it to the pull
request base and installs that commit's frozen dependencies. Local runs reuse
the existing dependency installation so the comparison remains offline.

Fixture selection follows the packed package exports, not its version number:
v2 packages expose `/utils`; v3 packages expose `/evm` and `/solana`. An
unknown or ambiguous export shape fails the run. The first promotion compares
the actual v2 `release` base with the v3 candidate under declared major changesets.
Subsequent v3 patch/version-only checks use their actual `release`-line base;
both sides compile v3 consumer fixtures and strict v3 assignability checks apply.
Run the pre-v3 ancestor separately as an additional migration audit; it verifies
the frozen v2 consumer without replacing the promotion-base check:

```bash
SDK_CONTRACT_BASE_SHA=1529637ccc2553b28bfcba3adb8bf6ac40285228 \
SDK_CONTRACT_INSTALL_BASE_DEPENDENCIES=1 bun run test:contract
```

`legacy-consumer.ts` intentionally retains the old shorthand for a genuine v2
baseline only. V3 fixtures use nested auth, and current-package negative probes
must continue to reject the removed inputs. A size failure is separate from
consumer compilation; do not suppress it to make the migration look green.
The command validates:

- every published subpath resolves, its declaration file exists, and its runtime
  export keys match the packed release package;
- patch releases keep the exact declared export inventory and require changed
  public types to be mutually assignable with the packed release. Text-equal
  symbols take a fast path; generic types use representative `never`, `any`,
  default, and SDK smart-session ABI instantiations. Namespaces,
  checker-sensitive declarations (explicit
  `any`, method or constructor syntax, and readonly object properties), and
  classes with private or protected members (including inherited members) keep
  their declarations and referenced declarations text-strict;
- representative consumer projects type-check configurations, selected root
  APIs, and every published subpath against both packages
  (`test/contract/fixtures/consumer.ts`). Type-only root exports must be imported
  here explicitly because runtime export-key checks cannot observe them;
- compatibility probes preserve address-only init data, legacy module shapes,
  and public error identity;
- optional-peer behavior — the root imports without `jose`, and `/jwt-server`
  declares no `express` peer, never imports it, and fails cleanly without
  `jose`;
- public error constructor identity survives across the package boundary;
- `publint` metadata validity;
- the per-entry `size-limit` gate for every published subpath.

The suite runs through `scripts/contract/run.ts`, which owns the build, pack,
consumer staging, compatibility report, and size run. A patch failure reports
only the affected entry point and symbol with its base and current declarations.
Minor and major changes keep their existing additive and well-formedness rules.
`vitest.config.contract.ts` only discovers the `*.ctest.ts` assertions and
requires the staged environment.
