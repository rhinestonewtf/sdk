// Public account/transaction/session configuration types relocated verbatim
// from the legacy `src/types.ts` so the published surface no longer depends on
// the legacy tree. Internal resolved config shapes live in `./resolved`.

import type {
  Abi,
  AbiFunction,
  Account,
  Address,
  Chain,
  Hex,
  TypedData,
  TypedDataDomain,
} from 'viem'
import type { WebAuthnAccount } from 'viem/account-abstraction'
import type { AccountType } from '../accounts/types'
import type {
  HyperCoreChain,
  NonEvmAddress,
  SolanaAddress,
  SolanaChain,
  SolanaInstructionInput,
  StellarChain,
  TronChain,
} from '../chains/non-evm'
import type {
  AppFeeRate,
  ProtocolFeeRate,
  SerializedIntentInput,
  SettlementLayerFilter,
  SwapQuoter,
  SwapQuoterFilter,
} from '../clients/orchestrator/public'
import type { HyperliquidConfig } from '../hypercore/market'
import type {
  ClosePerpRequest,
  HyperCoreOptions,
  OpenPerpRequest,
} from '../hypercore/types'
import type { SwapVenueFor } from '../modules/validators/smart-sessions/swap/scope'
import type {
  DroppedSettlementLayer,
  SessionAccess,
  SettlementCoverage,
  StableSwapFloor,
} from '../modules/validators/smart-sessions/types'

// Module type discriminator relocated verbatim from the legacy
// `src/modules/common.ts` to preserve the exact published declaration closure.
const MODULE_TYPE_VALIDATOR = 'validator'
const MODULE_TYPE_EXECUTOR = 'executor'
const MODULE_TYPE_FALLBACK = 'fallback'
const MODULE_TYPE_HOOK = 'hook'

type ModuleType =
  | typeof MODULE_TYPE_VALIDATOR
  | typeof MODULE_TYPE_EXECUTOR
  | typeof MODULE_TYPE_FALLBACK
  | typeof MODULE_TYPE_HOOK

// Resolved auth provider shape relocated verbatim from the legacy
// `src/auth/provider.ts`; referenced only by the internal `_authProvider` slot.
interface AuthProvider {
  getHeaders(): Promise<Record<string, string>>
  getSubmitHeaders(
    intentInput: SerializedIntentInput,
    isSponsored: boolean,
  ): Promise<Record<string, string>>
}

interface SafeAccount {
  type: 'safe'
  version?: '1.4.1'
  adapter?: '1.0.0' | '2.0.0'
  nonce?: bigint
}

interface NexusAccount {
  type: 'nexus'
  version?: '1.2.0' | '1.2.1'
  salt?: Hex
}

interface KernelAccount {
  type: 'kernel'
  version?: '3.3'
  salt?: Hex
}

interface StartaleAccount {
  type: 'startale'
  version?: '1.0.0' | '1.0.1'
  salt?: Hex
}

interface HcaAccount {
  type: 'hca'
  // Custom HCA factory. Defines the CREATE3 deploy address and, via its
  // implementation, the account's default validator (the HCA module).
  // Defaults to the canonical HCA factory.
  factory?: Address
}

interface EoaAccount {
  type: 'eoa'
}

type AccountProviderConfig =
  | SafeAccount
  | NexusAccount
  | KernelAccount
  | StartaleAccount
  | HcaAccount
  | EoaAccount

interface OwnableValidatorConfig {
  type: 'ecdsa'
  accounts: Account[]
  threshold?: number
  module?: Address
}

/** One Quorum Signer owner and its non-zero voting weight. */
interface QuorumOwner {
  /** Viem account used to sign this owner's raw operation digest. */
  account: Account
  /** Weight contributed by a valid signature from this owner. */
  weight: bigint
}

/** Configure a weighted Quorum Signer validator deployed at `module`. */
interface QuorumValidatorConfig {
  type: 'quorum'
  /** Weighted EOA or EIP-1271 owners. The SDK can sign configured EOA accounts. */
  owners: QuorumOwner[]
  /** Minimum combined owner weight required to authorize an operation. */
  thresholdWeight: bigint
  /** Deployed Quorum Signer validator address shared by the account's chains. */
  module: Address
}

interface ENSValidatorConfig {
  type: 'ens'
  /** Each owner with an optional expiry. Omit `expiration` to never expire. */
  owners: { account: Account; expiration?: Date }[]
  threshold?: number
}

interface WebauthnValidatorConfig {
  type: 'passkey'
  accounts: WebAuthnAccount[]
  threshold?: number
  module?: Address
}

interface MultiFactorValidatorConfig {
  type: 'multi-factor'
  validators: (
    | OwnableValidatorConfig
    | ENSValidatorConfig
    | WebauthnValidatorConfig
  )[]
  threshold?: number
  module?: Address
}

type ProviderConfig = {
  type: 'custom'
  urls: Record<number, string>
}

type BundlerConfig =
  | {
      type: 'pimlico' | 'biconomy'
      apiKey: string
    }
  | {
      type: 'custom'
      url: string | Record<number, string>
    }

type PaymasterConfig =
  | {
      type: 'pimlico' | 'biconomy'
      apiKey: string
    }
  | {
      type: 'custom'
      url: string | Record<number, string>
    }

type OwnerSet =
  | OwnableValidatorConfig
  | QuorumValidatorConfig
  | ENSValidatorConfig
  | WebauthnValidatorConfig
  | MultiFactorValidatorConfig

interface SudoPolicy {
  type: 'sudo'
}

interface UniversalActionPolicy {
  type: 'universal-action'
  valueLimitPerUse?: bigint
  rules: [UniversalActionPolicyParamRule, ...UniversalActionPolicyParamRule[]]
}

interface UniversalActionPolicyParamRule {
  condition: UniversalActionPolicyParamCondition
  calldataOffset: bigint
  usageLimit?: bigint
  referenceValue: Hex | bigint
}

type UniversalActionPolicyParamCondition =
  | 'equal'
  | 'greaterThan'
  | 'lessThan'
  | 'greaterThanOrEqual'
  | 'lessThanOrEqual'
  | 'notEqual'
  | 'inRange'

// ArgPolicy is the expression-tree successor to UniversalActionPolicy. Same
// per-rule leaf semantics, but rules are composed with AND/OR/NOT nodes and
// arbitrary nesting instead of an implicit all-AND fixed array. Use when a
// session needs disjunction (e.g. "recipient == alice OR recipient == bob") —
// for plain AND-of-rules, UniversalActionPolicy is simpler and cheaper to init.
type ArgPolicyExpression =
  | { type: 'rule'; rule: UniversalActionPolicyParamRule }
  | { type: 'not'; child: ArgPolicyExpression }
  | { type: 'and'; left: ArgPolicyExpression; right: ArgPolicyExpression }
  | { type: 'or'; left: ArgPolicyExpression; right: ArgPolicyExpression }

interface ArgPolicy {
  type: 'arg-policy'
  valueLimitPerUse?: bigint
  expression: ArgPolicyExpression
}

interface SpendingLimitsPolicy {
  type: 'spending-limits'
  limits: {
    token: Address
    amount: bigint
  }[]
}

interface TimeFramePolicy {
  type: 'time-frame'
  validUntil: number
  validAfter: number
}

interface UsageLimitPolicy {
  type: 'usage-limit'
  limit: bigint
}

interface ValueLimitPolicy {
  type: 'value-limit'
  limit: bigint
}

interface IntentExecutionPolicy {
  type: 'intent-execution'
}

interface Permit2ClaimPolicy {
  type: 'permit2'
  /** Whitelisted Permit2 spender addresses */
  spenders?: Address[]
  /** Permitted input tokens per origin chain */
  sourceTokens?: { chain: Chain; address: Address }[]
  /** Permitted output tokens per destination chain */
  destinationTokens?: { chain: Chain; address: Address }[]
  /** Permitted recipients per destination chain (use `'any'` to allow all) */
  recipients?: { chain: Chain; address: Address | 'any' }[]
  /**
   * Enforce that the destination recipient is the smart account. The claim
   * policy checks Permit2 claims only, so beside the session's wildcard
   * fallback this holds for intents settled through `ACROSS`, not for those
   * settled through an IntentExecutor layer.
   */
  recipientIsAccount?: boolean
  /** Bounds for the Permit2 signature deadline */
  permitDeadline?: { min?: bigint; max?: bigint }
  /** Bounds for the mandate target fill deadline, per destination chain */
  fillDeadline?: { chain: Chain; min?: bigint; max?: bigint }[]
  /** Whether a claim must (`true`) or may not (`false`) carry pre-claim calls, per origin chain */
  originOps?: { chain: Chain; required: boolean }[]
}

/**
 * Settlement layers supported by the cross-chain session abstraction.
 *
 * - `SAME_CHAIN` and `ACROSS` settle through Permit2 arbiters from the SDK's
 *   bundled allow-set. A smart account settles cross-chain through `ACROSS`,
 *   so a Permit2-layer permit without `fallback` must name only `ACROSS`.
 *   `ECO` is the retired Standard Eco arbiter and is refused: use `ECO_IE`.
 * - `CCTP` (USDC), `OFT` (USDT0), `ECO_IE` (the USD stablecoins the
 *   orchestrator serves for Eco), `SAME_CHAIN_IE` (a transfer, or a Rhinestone
 *   Swapper swap, on the session's own chain) and `LZ` (USDC over Stargate or
 *   CCTP) settle by the account executing the call. Naming any of them makes
 *   the permit **settlement-scoped**: the session may only make those layers'
 *   calls and their approve, with the `from` token, the `to` chains and
 *   recipients, and `maxAmount` pinned in the calldata. Their addresses come
 *   from `GET /chains`, so create these sessions with `sdk.createSession`.
 *
 *   A permit may name several of `CCTP`, `OFT`, `ECO_IE` and `LZ`, and each
 *   must be able to settle it on the session's chain. `maxAmount` caps each
 *   layer's call and is one budget across their approves, so an allowance the
 *   account already gave one of their contracts can move more in total. `OFT`
 *   and `LZ` cannot be combined, `SAME_CHAIN_IE` cannot be combined with
 *   another layer, and `maxFeeBps` needs `ECO_IE`. A `to.minAmount` binds
 *   every named layer. With `ECO_IE` among several layers, an intent
 *   below Eco's floor may route through another layer, or fail if Eco is
 *   picked.
 *
 *   Without `fallback`, such a permit may also name `ACROSS`. The session
 *   then holds both surfaces: the layers' calls, and the ACROSS claim policy
 *   bound as for an `ACROSS`-only permit. The recipient is pinned on every
 *   route (a leg without one, to the account), and `approve(Permit2)` joins
 *   the layers' approve, so what the session approves stays within one
 *   `maxAmount` across all of them. Unlike the layers, the ACROSS route has
 *   no per-call amount cap and no output floor: it is bounded by that
 *   approve cap and by the claim policy's token,
 *   chain and recipient, and an allowance the account already gave Permit2
 *   is not counted against `maxAmount`. `ACROSS` cannot enforce
 *   `to.minAmount` or `maxFeeBps`, and the layers cannot enforce
 *   `fillDeadline`, so any of them is refused in such a permit.
 *
 *   `settlementLayers: 'all'` names `ACROSS` and every one of `CCTP`, `OFT`,
 *   `ECO_IE` and `LZ` that can settle the permit on the session's chain,
 *   fields included, and drops the rest into `settlementCoverage.dropped`
 *   with the reason. `ACROSS` is dropped where a permit naming it is refused,
 *   e.g. for a `to.minAmount`, `maxFeeBps`, a native token, or a reusable
 *   session on a chain without Permit2SenderPolicy; with a `fillDeadline`, the
 *   other layers are dropped instead. A `from` token no other layer serves
 *   builds an ACROSS-only session. Kept or named beside the layers, ACROSS
 *   has the bounds above, so for a `from` leg without its own `maxAmount`
 *   nothing caps what it moves (`validateSession` warns with
 *   `UNCAPPED_ACROSS_ROUTE`): set `maxAmount` on each `from`
 *   leg, or name the other layers to leave it out. It never includes `SAME_CHAIN_IE`, is refused
 *   when no layer qualifies, and refuses a dropped `ECO_IE` when `maxFeeBps`
 *   is set. It resolves against `GET /chains` and the clock at creation, so
 *   store the created session rather than rebuilding it from `'all'`. A
 *   permit without `fallback` that names no layer gets `'all'`.
 *
 *   A settlement-scoped permit cannot be combined with `SAME_CHAIN`, nor
 *   share a session with another permit. `OFT` and `LZ` require
 *   `oneTimeUse`, or both a `maxNativeFee` and a `maxAmount` on the chain's
 *   `from` leg: each send pays a native LayerZero fee that `maxAmount` does not
 *   bound, and without `maxAmount` a reusable key could cycle the whole balance
 *   (without them, `'all'` drops these layers), and only
 *   sponsored intents without an app fee settle through it unless it sets
 *   `allowFees`. `ECO_IE` needs `maxAmount`, a delivery floor (`maxFeeBps` or
 *   `to.minAmount`), and any `validUntil` at least 7 days ahead (see
 *   {@link CrossChainPermissionInput.validUntil}).
 */
type CrossChainSettlementLayer =
  | 'SAME_CHAIN'
  | 'ECO'
  | 'ACROSS'
  | 'CCTP'
  | 'OFT'
  | 'ECO_IE'
  | 'SAME_CHAIN_IE'
  | 'LZ'

/**
 * A high-level permit that authorises a session key to move funds
 * between two chains via Permit2 arbiter settlement. The SDK expands
 * one `CrossChainPermit` into a {@link Permit2ClaimPolicy} (claim-side)
 * plus a capped `approve(Permit2, amount)` per `from` token. The claim
 * policy itself doesn't check amounts, and the cap bounds only what the
 * session approves: an allowance the account already holds for Permit2 is
 * not bounded by it.
 *
 * Resolved from {@link CrossChainPermissionInput} by the SDK; consumers
 * normally set `SessionDefinition.crossChainPermits` with the input shape,
 * not this one. Exported as a low-level escape hatch.
 */
interface CrossChainPermit {
  /**
   * Allowed source legs: chain + token (+ optional max amount cap).
   * Omit for no source-token restriction (any token on any chain may be
   * pulled) — only the arbiter whitelist, deadline, and bridge-to-self
   * flag then constrain the source side. On a Permit2-route permit,
   * `maxAmount` with `fallback` requires `oneTimeUse`, and a native token
   * is refused.
   */
  from?: {
    chain: Chain
    token: Address
    maxAmount?: bigint
    maxNativeFee?: bigint
  }[]
  /**
   * Allowed destination legs: chain + token (+ optional recipient pin).
   * Omit for no destination-token restriction. Note `recipientIsAccount`
   * still constrains the destination recipient even when `to` is absent.
   * With `fallback`, a recipient pin holds only for intents settled through
   * `ACROSS` (see `allowRecipientNotAccount`).
   */
  to?: ToLeg[]
  /**
   * Optional end of the permit's window — unix seconds. See
   * {@link CrossChainPermissionInput}.
   */
  validUntil?: bigint
  /** Optional start of the permit's window — unix seconds. */
  validAfter?: bigint
  /** Per-destination fill-deadline windows — unix seconds */
  fillDeadline?: { chain: Chain; min?: bigint; max?: bigint }[]
  /**
   * Enforce bridge-to-self (the destination recipient must be the smart
   * account). Defaults to `true` when resolved from
   * {@link CrossChainPermissionInput}. With `fallback`, it holds only for
   * intents settled through `ACROSS` (see `allowRecipientNotAccount`).
   */
  recipientIsAccount?: boolean
  /**
   * Settlement layers this session is permitted to use. Omit (or pass
   * `[]`) for `'all'`, or for `ACROSS` with `fallback`. See
   * {@link CrossChainPermissionInput.settlementLayers}.
   */
  settlementLayers?: CrossChainSettlementLayer[] | 'all'
  /** `ECO_IE` only, and refused beside `ACROSS`. See {@link CrossChainPermissionInput.maxFeeBps}. */
  maxFeeBps?: number
  /** See {@link CrossChainPermissionInput.allowFees}. */
  allowFees?: boolean
  /** `ACROSS` only. See {@link CrossChainPermissionInput.preClaimOps}. */
  preClaimOps?: 'none'
}

interface FromLeg {
  chain: Chain
  token: Address
  /**
   * Cap on what the session may move from this leg's token on its chain,
   * across every route the permit settles through: it caps the sum of the
   * session's approves of that token. With `oneTimeUse` that is one
   * settlement; without it, a lifetime total shared by every intent the
   * session signs, not a per-intent cap.
   *
   * Enabling the session again resets the budget, so `getSessionDetails`
   * refuses to sign for such a session that is already enabled unless you
   * pass `allowBudgetReset`. Disabling it and enabling it again also starts
   * a fresh budget, by the owner's choice. Build the session once and store it: a
   * definition using `'all'` or naming no layers resolves against
   * `GET /chains` and the clock, so rebuilding it can give another
   * permissionId, whose enable starts a new budget beside what the old
   * session has left.
   *
   * It does not count the allowances the account already holds, which
   * the session's routes can still spend: one the owner gave Permit2 or a
   * bridge, or one another session left. For the cap to be the most the
   * session can move, revoke those allowances for the token first. Each
   * layer that pulls the token (including `ACROSS` through Permit2) also
   * counts its own pulls against `maxAmount`, so with such an allowance the
   * total can reach `maxAmount` times the number of those layers in the
   * permit, on a reusable session over its life, still only to the pinned
   * recipients. It does
   * not count the `allowFees` calls either, which have caps of their own. On
   * the wrapped native token, the native wrap is capped at `maxAmount` over
   * the session's life as well, on a budget of its own.
   * With `fallback` it requires `oneTimeUse`, and `preClaimOps: 'none'`
   * refuses it.
   */
  maxAmount?: bigint
  /**
   * `LZ` and `OFT` only: the most native value, in wei of this chain's native
   * token, the session may send with those layers' calls on this chain to pay
   * LayerZero messaging fees. A lifetime total like `maxAmount`. Required for
   * those layers without `oneTimeUse`, together with `maxAmount` on the same
   * chain; with `oneTimeUse`, it caps that one settlement.
   *
   * It counts the native each call sends, not what is spent after refunds: a
   * send that overpays and is refunded still uses the budget, so later sends
   * can be refused while the account keeps the native. The key can also spend
   * the whole budget as real LayerZero fees on sends of 1 token unit, so set
   * it to what you accept to lose to fees, not to an expected fee times the
   * number of sends.
   *
   * It bounds native only. The tokens these layers move stay bounded by
   * `maxAmount`, including its multiple across layers when the account holds
   * an allowance the session did not grant (see `maxAmount`).
   */
  maxNativeFee?: bigint
}

interface ToLeg {
  chain: Chain
  token: Address
  /**
   * The recipient this leg must deliver to, or `'any'`. With `fallback`, the
   * pin holds only for intents settled through `ACROSS` (see
   * `allowRecipientNotAccount`).
   */
  recipient?: Address | 'any'
  /**
   * `SAME_CHAIN_IE` swaps, `ECO_IE`, `OFT` and `LZ`: the least amount of
   * `token` the swap, Eco route or OFT/Stargate send must deliver, in `token`'s
   * smallest units. Required for a swap (with `maxAmount`), since the session
   * key otherwise sets the swap's output bound; `maxAmount : minAmount` is the
   * worst rate accepted.
   *
   * Every layer in the permit must enforce it: one that cannot (always `CCTP`)
   * is refused when named and dropped under `'all'`. Where both tokens'
   * decimals are served, a value outside half of to all of a `from` leg's
   * `maxAmount` is refused as a units mistake.
   *
   * - `ECO_IE`: prices any pair of tokens served for `ECO_IE` and stands in for
   *   `maxFeeBps` (given both, the higher floor applies). Without `maxFeeBps`,
   *   every `from` leg must give the same `maxAmount`, and a `to` leg named
   *   twice the same `minAmount`.
   * - `OFT`: optional; floors the send's `minAmountLD`, so a smaller send is
   *   refused. Both tokens need served, equal decimals; positive, at most
   *   uint64.
   * - `LZ`: optional, on a leg LZ reaches over Stargate; caps the pool's fee at
   *   `amount sent − minAmount`. Refused at zero or above uint64, on a leg LZ
   *   reaches over CCTP, beside a second `to` leg on the same chain, and unless
   *   both tokens are served USD stablecoins with equal decimals.
   *
   * `OFT` and `LZ` quote with about 1% slippage, so set it to at most ~99% of
   * the expected send or the session cannot settle it.
   */
  minAmount?: bigint
}

/**
 * Ergonomic input for a cross-chain session permit. Set on
 * `SessionDefinition.crossChainPermits`; token fields are per-chain ERC-20
 * addresses (v2 no longer accepts symbols) and the SDK resolves `Date`s to
 * on-chain deadlines, then expands
 * each entry into a {@link Permit2ClaimPolicy} (claim-side) plus the capped
 * Permit2 approve its settlement needs.
 */
interface CrossChainPermissionInput {
  /**
   * Source chain + token (+ optional max amount cap). Pass a single leg
   * or an array for multi-leg permits. Omit for no source-token
   * restriction (any token on any chain may be pulled) — the arbiter
   * whitelist, deadline, and bridge-to-self flag still apply.
   *
   * On a Permit2 layer, each `from` token on the session's chain gets the
   * `approve(Permit2, amount)` its settlement needs, capped at the largest
   * `maxAmount` of its legs (uncapped if any leg sets none); with `fallback`
   * it gets none, and the wildcard admits its approves. A Permit2-layer
   * permit must name an ERC-20 `from` token on the session's chain unless the
   * session sets `fallback`. A wrapped native `from` leg with a `maxAmount`
   * also gets the wrapped native `deposit()`, its value capped at that amount,
   * so native funds can be wrapped; the wrapped native address comes from
   * the orchestrator's `GET /chains`, which `sdk.createSession` reads.
   */
  from?: FromLeg | FromLeg[]
  /**
   * Destination chain + token (+ optional recipient pin). Pass a single
   * leg or an array for fan-out destinations. Omit for no
   * destination-token restriction; `recipientIsAccount` still constrains
   * the recipient. On a Permit2 layer without `fallback`, a native token is
   * refused: name the wrapped native token. With `fallback`, a recipient pin
   * holds only for intents settled through `ACROSS` (see
   * `allowRecipientNotAccount`).
   */
  to?: ToLeg | ToLeg[]
  /**
   * Optional end (exclusive) of the permit's window, a future `Date`. Either
   * end alone sets the window, a time-frame policy on every action the permit
   * adds: its Permit2 approve, wrapped-native `deposit()`, fee calls and
   * pre-claim action (with `fallback`, also the wildcard), or each
   * IntentExecutor layer's calls and, without `oneTimeUse`, the pre-claim
   * action. On a Permit2 layer the claim accepts a Permit2 deadline before
   * it. Needs no `oneTimeUse`.
   *
   * For `ECO_IE` the earlier of this and `oneTimeUse.validUntil` must be at
   * least 7 days ahead, and `ECO_IE` is usable only until it minus 7 days.
   * Only when neither is set does an unfilled `ECO_IE` reward have no refund
   * deadline.
   */
  validUntil?: Date
  /**
   * Optional start of the permit's window, earlier than `validUntil` and
   * rounded up to a whole second. On a
   * Permit2 layer it is also the earliest Permit2 deadline the claim accepts,
   * and the window joins the session's ERC-1271 policies so no claim is
   * signed before it opens (a `signing` window there is narrowed to both).
   */
  validAfter?: Date
  /** Per-destination fill-deadline windows. */
  fillDeadline?: { chain: Chain; min?: Date; max?: Date }[]
  /**
   * Allow the destination recipient to differ from the smart account
   * (the sponsor funding the cross-chain transfer). Defaults to `false`,
   * which enforces bridge-to-self on-chain, so the session key can only
   * deliver to the account. Set to `true` to opt out explicitly.
   *
   * On a Permit2-layer permit the recipient (this default, or a `to` leg's
   * `recipient`) is enforced by the Permit2 claim policy, which checks
   * `ACROSS` claims. With `fallback` set, intents may also settle through
   * IntentExecutor layers, whose calls the wildcard admits without reading
   * their recipient: there the pin is not enforced. `validateSession` warns
   * with `FALLBACK_RECIPIENT_PIN_ACROSS_ONLY`. For a recipient enforced on
   * IntentExecutor layers, use a settlement-scoped permit (the recipient is
   * pinned in the layer's calldata) without `fallback`.
   */
  allowRecipientNotAccount?: boolean
  /**
   * Settlement layers this session is permitted to use. Omit (or pass
   * `[]`) for `'all'`, which resolves against `GET /chains`: create the
   * session with `sdk.createSession`, or pass `settlement` to `toSession`.
   * With `fallback`, which `'all'` cannot share a session with, omitting it
   * means `ACROSS`. Without `fallback`, the only Permit2 layer a permit may
   * name is `ACROSS`, alone or beside IntentExecutor layers.
   *
   * `CCTP`, `OFT`, `ECO_IE`, `SAME_CHAIN_IE` and `LZ` are IntentExecutor
   * layers: naming them scopes the session to those layers' calls (and the
   * ACROSS claim, when named too), and `'all'` to `ACROSS` and every bridging
   * one that can settle the permit (see {@link CrossChainSettlementLayer}).
   * Under `'all'` the ACROSS route has no per-call amount cap and no output
   * floor, only the session's approve cap (`maxAmount`) and the claim's
   * token, chain and recipient; name the layers
   * to leave it out. `ECO`, the retired Permit2 Eco arbiter, is refused: use
   * `ECO_IE`.
   *
   * Intents signed with the session offer the orchestrator only routes it
   * admits: the layers kept, or `ACROSS` for a Permit2-layer permit. With
   * `fallback`, they instead exclude only the Permit2 arbiters
   * the permit does not name. An intent's own `settlementLayers` can only
   * narrow this, and one that leaves no layer throws.
   */
  settlementLayers?: CrossChainSettlementLayer[] | 'all'
  /**
   * `ECO_IE` only: the solver keeps at most `maxFeeBps` of `maxAmount`, in basis
   * points. The route must deliver at least `maxAmount × (1 − maxFeeBps / 10000)`,
   * rescaled to the `to` token's decimals: a floor on the cap, not a fee on the
   * reward actually sent. Without `oneTimeUse` that holds for every intent, so
   * one smaller than the floor does not settle through `ECO_IE`, and the
   * solvers keep at most `maxFeeBps` of `maxAmount` over the session's
   * lifetime. `ACROSS` cannot enforce it, so a permit naming
   * `ACROSS` refuses it and `'all'` leaves `ACROSS` out.
   */
  maxFeeBps?: number
  /**
   * Also let the session pay the intent's app fee (and a user-paid protocol
   * fee) to the orchestrator's fee collector, and approve and call its
   * paymaster for unsponsored gas. Defaults to `false`: an intent that carries
   * an app fee or a protocol fee taken from the `from` token does not settle,
   * nor, on IntentExecutor layers, one with unsponsored gas. On a Permit2
   * layer it also needs a `from` token on the session's chain, even with
   * `fallback: 'intentExecution'`, and cannot be combined with
   * `preClaimOps: 'none'`. With `fallback: 'intentExecution'`, the paymaster
   * approve is left to the wildcard: only the transfer and the callback are
   * added. With `fallback: 'sudo'` it adds nothing: the wildcard admits every
   * fee call.
   *
   * - Each fee call has its own cumulative cap of 5 USD (30 USD on Ethereum
   *   mainnet), not one per session: the collector transfer and the paymaster
   *   approve one per `from` token, the paymaster callback one shared across
   *   tokens. So one token can pay up to about twice the cap (app fee plus
   *   gas), and N tokens up to N times the cap of app fee.
   * - Every `from` token on the session's chain must be one the orchestrator
   *   serves for these layers (USD stablecoins today) and lists in
   *   `settlement.usdStablecoins` with 6 or 18 decimals; the cap is scaled to
   *   them. All `from` tokens on the chain must have the same decimals.
   * - The fee addresses come from the orchestrator's `GET /chains`, so create
   *   the session with `sdk.createSession`.
   * - The orchestrator sizes the paymaster approve and callback at the refund
   *   ceiling (about 1.8x the gas estimate) and the fee transfer at the full
   *   fee. An intent whose ceiling or fee exceeds the remaining cap (e.g.
   *   Ethereum mainnet gas at high prices, an app fee over the cap, or a reusable
   *   session that has used its budget) is refused: it fails closed.
   */
  allowFees?: boolean
  /**
   * `ACROSS` only, alone or beside IntentExecutor layers: its claim may not
   * carry pre-claim calls. A reusable
   * scoped session does not need it on a chain with Permit2SenderPolicy (see
   * `fallback`); elsewhere it is what bounds one. The session then settles
   * only intents that need no pre-claim call: the account already holds
   * enough Permit2 allowance for the `from` token, no fee is taken from it,
   * and no native token is wrapped; one that needs a pre-claim call is
   * refused before signing. Intents must list their
   * `sourceChains`. It cannot be combined with `oneTimeUse`, whose burn is
   * itself a pre-claim call, with `allowFees`, or with a `maxAmount`, which
   * would not count the allowance its claims spend.
   *
   * The session must be enabled before its first intent, since an enable
   * rides a pre-claim call: sign `account.getSessionDetails([session])` with
   * `account.signEnableSession`, then send `enableSession` from
   * `@rhinestone/sdk/actions/smart-sessions` as an owner-signed transaction.
   */
  preClaimOps?: 'none'
}

type Policy =
  | SudoPolicy
  | UniversalActionPolicy
  | ArgPolicy
  | SpendingLimitsPolicy
  | TimeFramePolicy
  | UsageLimitPolicy
  | ValueLimitPolicy
  | IntentExecutionPolicy

/** @internal */
interface FallbackAction {
  policies?: Policy[]
}

/** @internal */
interface ScopedAction {
  target: Address
  selector: Hex
  policies?: Policy[]
}

/** @internal */
type Action = FallbackAction | ScopedAction

/** Extract function names from an ABI. */
type FunctionNames<TAbi extends Abi> = Extract<
  TAbi[number],
  { type: 'function' }
>['name']

/** Pull the AbiFunction entry for a given name (union if overloaded). */
type GetFunction<TAbi extends Abi, TName extends string> = Extract<
  TAbi[number],
  { type: 'function'; name: TName }
>

/**
 * Map a Solidity type string to the TypeScript value a developer provides as
 * `value` in a param constraint. Dynamic types resolve to `never` so the
 * compiler prevents rules on params the on-chain policy cannot compare.
 */
type AbiTypeToValue<T extends string> = T extends `${string}[${string}]`
  ? // Arrays (fixed or dynamic) occupy more than one word or live behind an
    // offset pointer, so a single 32-byte `ref` comparison cannot address them.
    // Checked FIRST: `uint256[]` would otherwise match `uint${string}` and be
    // typed `bigint`, compiling fine and only failing at runtime.
    never
  : T extends 'address'
    ? Address
    : T extends 'bool'
      ? boolean
      : T extends `uint${string}`
        ? bigint
        : T extends `int${string}`
          ? bigint
          : T extends `bytes${infer N}`
            ? N extends ''
              ? never
              : Hex
            : never

type ParamValue<
  TFn extends AbiFunction,
  TParamName extends string,
> = AbiTypeToValue<Extract<TFn['inputs'][number], { name: TParamName }>['type']>

type NamedInputs<TFn extends AbiFunction> = Extract<
  TFn['inputs'][number],
  { name: string }
>

/**
 * Conditions expressible with a single reference value. `inRange` is excluded
 * deliberately: it needs two bounds packed into one 32-byte `ref`, which this
 * shape cannot express — use the `{ min, max }` form below instead.
 */
type SingleValueCondition = Exclude<
  UniversalActionPolicyParamCondition,
  'inRange'
>

// A constraint on a single named parameter. Three shapes:
//   - { condition, value, usageLimit? } : single comparison (AND-conjunctive,
//     emits universal-action when every param uses this form)
//   - { min, max }                       : inclusive bounds — compiles to
//     AND(greaterThanOrEqual, lessThanOrEqual), forces arg-policy
//   - { anyOf: [v1, v2, ...] }           : OR of EQUAL rules (allowlist) —
//     forces the function to emit arg-policy
type ParamConstraint<TValue> =
  | {
      condition: SingleValueCondition
      value: TValue
      usageLimit?: bigint
      min?: never
      max?: never
      anyOf?: never
    }
  | {
      /** Inclusive lower bound. Pairs with `max`. */
      min: TValue
      /** Inclusive upper bound. Pairs with `min`. */
      max: TValue
      usageLimit?: bigint
      condition?: never
      value?: never
      anyOf?: never
    }
  | {
      anyOf: readonly [TValue, ...TValue[]]
      condition?: never
      value?: never
      usageLimit?: never
      min?: never
      max?: never
    }

// Compile-time gates for sugar fields that only make sense on certain ABIs.
// Match the on-chain selector dispatch in ERC20SpendingLimitPolicy: name must
// be one of the four ERC-20 transfer/approve selectors AND shape must match.
type IsERC20TransferLike<TFn extends AbiFunction> = TFn['name'] extends
  | 'approve'
  | 'increaseAllowance'
  | 'transfer'
  ? TFn['inputs'] extends readonly [{ type: 'address' }, { type: 'uint256' }]
    ? true
    : false
  : TFn['name'] extends 'transferFrom'
    ? TFn['inputs'] extends readonly [
        { type: 'address' },
        { type: 'address' },
        { type: 'uint256' },
      ]
      ? true
      : false
    : false

type IsPayable<TFn extends AbiFunction> =
  TFn['stateMutability'] extends 'payable' ? true : false

// `never` on the sugar field rejects any user-supplied value at the call site,
// turning a footgun (e.g. spendingLimit on vault.deposit) into a compile error.
type SpendingLimitField<TFn extends AbiFunction> =
  IsERC20TransferLike<TFn> extends true
    ? { spendingLimit?: { token: Address; amount: bigint } }
    : { spendingLimit?: never }

type ValueLimitField<TFn extends AbiFunction> = IsPayable<TFn> extends true
  ? { valueLimit?: bigint }
  : { valueLimit?: never }

type PermissionFunctionConfig<TFn extends AbiFunction> = {
  /** `valueLimitPerUse` embedded in universal/arg-policy `ActionConfig`. */
  valueLimitPerUse?: bigint
  params?: {
    [K in NamedInputs<TFn>['name']]?: ParamConstraint<ParamValue<TFn, K>>
  }
  /**
   * Per-action call cap. Emits a standalone `usage-limit` policy.
   * Counter is scoped to this single action — `transfer.maxUses=10` and
   * `approve.maxUses=10` are independent counters.
   */
  maxUses?: bigint
  /**
   * Exclusive upper bound on `block.timestamp` for this function, a future
   * `Date`. Pairs with `validAfter` into one `time-frame` policy. If only one
   * of the two is set, the other defaults to "always passes" (validAfter=0 /
   * validUntil=year-2100). While any action has a window, an ERC-1271 signing
   * surface outside claim policies is bounded by the time they allow together.
   * Under the default salt, see `ACTION_WINDOW_SHARED_PERMISSION_ID` on
   * `saltMode`.
   */
  validUntil?: Date
  /**
   * Lower bound on `block.timestamp`, rounded up to a whole second; earlier
   * than `validUntil`.
   */
  validAfter?: Date
} & SpendingLimitField<TFn> &
  ValueLimitField<TFn>

interface Permission<TAbi extends Abi = Abi> {
  abi: TAbi
  address: Address
  functions: {
    [K in FunctionNames<TAbi>]?: PermissionFunctionConfig<
      GetFunction<TAbi, K> & AbiFunction
    >
  }
}

type PermissionsForAbis<TAbis extends readonly Abi[]> = {
  [K in keyof TAbis]: TAbis[K] extends Abi ? Permission<TAbis[K]> : never
}

/**
 * Per-session override for SmartSession policy singleton addresses.
 *
 * Defaults are the latest canonical V2 deployments. Provide a partial map to
 * pin one or more policies to non-default addresses — primarily for backwards
 * compatibility with accounts that already enabled sessions against the
 * previous V1 deployments.
 *
 * Resolved addresses are baked into `Session.actions[i].actionPolicies[j].policy`
 * at construction time, so this only needs to be set on `SessionDefinition` —
 * downstream consumers read the already-resolved values off the `Session`.
 */
interface SessionPolicyAddresses {
  sudo?: Address
  universalAction?: Address
  /**
   * Further deployments of the canonical UniversalActionPolicy bytecode on the
   * session's chain, each distinct from every other policy address. An
   * action's AND-only ArgPolicy is then installed as UniversalActionPolicy
   * configs of up to 16 rules each, one per deployment, which can lower the
   * storage written at enable; it stays an ArgPolicy when there are too few.
   * `sdk.createSession` checks each copy holds `universalAction`'s code;
   * `toSession` cannot. Not available with `saltMode: 'v1'`. Defaults to the
   * three deployed copies for a session with an IntentExecutor-layer
   * `crossChainPermits` entry on a chain that has them, unless
   * `universalAction` is overridden; otherwise none. Set `[]` to opt out.
   */
  universalActionCopies?: readonly Address[]
  argPolicy?: Address
  spendingLimits?: Address
  /**
   * The TimeFramePolicy every window installs. The default holds a window on
   * actions and ERC-1271 checks; on a chain where it is not deployed, an
   * action window needs this set, and a `signing` window uses the previous
   * deployment, `0x0000000000D30f611fA3bf652ac6879428586930`. That deployment
   * holds a window on ERC-1271 checks only, so pass it only to rebuild a
   * session enabled with it.
   */
  timeFrame?: Address
  usageLimit?: Address
  valueLimit?: Address
  // Used by `oneTimeUse` sessions. Defaults to the deployed OneTimeUseIdPolicy on
  // chains that have one; required elsewhere.
  oneTimeUseId?: Address
}

/** An EIP-712 domain and canonical schema that a scoped session may sign. */
interface SessionSigningContent {
  /** The exact application domain. Omitted fields are not inferred. */
  domain: TypedDataDomain
  /** The primary type and every custom type reachable from it. */
  types: TypedData
  primaryType: string
}

/**
 * ERC-1271 signing capability for a Smart Session.
 *
 * Omitting this field preserves the legacy unrestricted behavior. Scoped
 * signing matches the domain and schema only, not message field values, and
 * uses one validity window for every allowed schema. The production SDK does
 * not yet emit scoped ERC-7739 signatures, so scoped direct signing fails
 * locally until the deployed nested-signing path is remediated.
 */
type SessionSigning =
  | { mode: 'disabled' }
  | {
      mode: 'unrestricted'
      validAfter?: Date
      validUntil?: Date
    }
  | {
      mode: 'scoped'
      allowedContents: readonly SessionSigningContent[]
      validAfter?: Date
      validUntil?: Date
    }

/**
 * Restrict a session to swapping one token for another through named venues.
 *
 * The only ops such a session can run are: approve the sell token to a listed
 * venue's spender, and call that venue's swap entrypoint with the sell token,
 * buy token and recipient pinned. Declaring `swap` implies `restrictToActions`,
 * so the wildcard intent-execution fallback is dropped.
 *
 * Venues are named, not addressed — `via: [fynd()]`, not a router address. Every
 * router, selector and calldata offset lives inside the SDK, so callers need no
 * knowledge of how the swap is encoded on-chain.
 *
 * Which venue to name depends on who calls the aggregator. For orchestrator-
 * routed swaps the account calls the Rhinestone Swapper and the aggregator sits
 * inside its route. `zeroEx()` and `fynd()` authorise BOTH that wrapped shape
 * and a DIRECT router call by the account, because which one the orchestrator
 * emits depends on the swap's direction and the winning quoter — decided after
 * the session is signed.
 *
 * What a swap scope bounds: the ops runnable, the tokens, the recipient, and
 * total sell-side spend. What it does not bound on its own is the QUALITY of
 * the swap — `minAmountOut` is not pinned, so an unrouted scope can spend up to
 * the cap and receive little or nothing. Name a venue rather than taking the
 * unrouted default when that matters.
 *
 * `chain` is what narrows `via`: the same `swap` block naming `fynd()` compiles
 * on Plasma and fails to compile on Optimism, where no TychoRouter is deployed.
 * Token addresses are per-chain too, so it is never inferrable.
 *
 * @example
 * ```ts
 * const session = await sdk.createSession({
 *   chain: plasma,
 *   owners: { type: 'ecdsa', accounts: [sessionKey] },
 *   swap: {
 *     sell: { token: usdc, maxTotal: parseUnits('1000', 6) },
 *     buy: { token: usdt0 },
 *     to: account.address,
 *     via: [zeroEx({ settler })],
 *   },
 * })
 * ```
 */
/**
 * Cumulative cap on sell-token spend, enforced on two surfaces so a
 * pre-existing allowance cannot be used to exceed it: as a spending-limit on
 * the approve, and as an accumulating bound on each swap's own sell amount.
 * Omit for no cap.
 *
 * With a single `sell.token` it is what it reads as: one lifetime cap on that
 * token. With `sell.tokens` it is a cap PER SURFACE, not one budget shared
 * across everything, because neither surface can express a shared counter:
 *
 * - approve — one permission per token, each carrying its own `maxTotal`
 *   spending limit. A permission's `address` IS the token, so N tokens are N
 *   counters, and the approve surface therefore admits up to N × `maxTotal`.
 * - swap — one accumulating counter per authorised call shape, shared by every
 *   token (with several sell tokens the token pins sit in one action's
 *   alternatives). Distinct venues are distinct actions, so each carries its
 *   own counter.
 *
 * So `maxTotal` bounds any one token's approvals and any one call shape's swap
 * volume; it is not a single ceiling on the session's total spend. Size it as
 * the per-token bound you are willing to grant, and treat the aggregate as
 * that times the number of tokens.
 */
type SwapSellCap = { maxTotal?: bigint }

interface SwapScope<TChainId extends number = number> {
  /**
   * The token this session may spend, or `tokens` for several — one session
   * then serves an account that may receive any of a set, which is the case
   * when the sender chooses what arrives.
   *
   * A single `token` is not `tokens` of length one: it keeps the rule shape and
   * policy type it has always produced, so sessions already signed against it
   * are unaffected.
   *
   * Several tokens are authorised as alternatives, so the rules grow with
   * tokens x named venues and the policy has a hard ceiling of 128. Three
   * tokens across two named aggregators encodes; four does not, and fails when
   * the session is built rather than silently dropping anything. Name fewer
   * venues if you need more tokens.
   */
  sell:
    | ({ token: Address; tokens?: never } & SwapSellCap)
    | ({
        tokens: readonly [Address, ...Address[]]
        token?: never
      } & SwapSellCap)
  buy: { token: Address }
  /**
   * Swap output recipient, normally the account itself. Pinned on-chain as an
   * argument rule, so a swap delivering elsewhere is rejected — verified live
   * against the production orchestrator.
   */
  to: Address
  /**
   * Venues this session may route through. Defaults to the Rhinestone Swapper,
   * which is the route the orchestrator emits for same-chain smart-account
   * swaps and covers whichever aggregator wins the quote. Name aggregators
   * explicitly only for flows where the account calls a router directly.
   */
  via?: readonly SwapVenueFor<TChainId>[]
  /**
   * Opt-in rate floor for a stable-to-stable swap. The Swapper takes
   * its output bound (`minAmountOut` / `amountOut`) from the caller and its
   * `calls[]` route may call anything, so without this a session key can set
   * that bound to zero and route the input away.
   *
   * On, every Swapper call must deliver at least
   * `ceil(maxTotal × (1 − slippage))` of the buy token on exact-in, and
   * `ceil(maxTotal ÷ (1 + slippage))` on exact-out (converted between the
   * tokens' decimals), while selling at most `maxTotal`, so no call executes
   * below floor/cap. `true` means 100 bps; pass `{ maxSlippageBps }` to choose.
   * Total sell is bounded by the approve's cumulative spending limit
   * (`maxTotal`) plus any allowance to the Swapper proxy that existed before
   * the session; exact-in and exact-out keep separate swap counters.
   *
   * Requires one sell token, `sell.maxTotal`, both tokens among the USD
   * stablecoins the orchestrator serves for the chain (`/chains`
   * `settlement.usdStablecoins`, so create the session with
   * `sdk.createSession`), and the Rhinestone Swapper as the only venue — a
   * direct aggregator call would bypass the floor. It also refuses `signing`,
   * `crossChainPermits` and any other action on the sell
   * token, Permit2 or the Swapper, and salts the session so it never shares a
   * permissionId with an unfloored one. An action on another contract that
   * already holds an allowance on the sell token is not checked.
   *
   * The floor is absolute, not proportional: a swap much smaller than
   * `maxTotal` cannot meet it. In practice the session is single-use — after
   * one full swap the remaining cap is below the floor.
   */
  stableFloor?: StableSwapFloor
  /**
   * Optional end (exclusive) of the swap window, a future `Date`. Either end
   * alone sets the window, a time-frame policy on every action the scope adds
   * (each sell token's approve and each venue's swap call), so the session
   * swaps only inside it. Other actions in the session are not windowed, and
   * an allowance granted inside the window stays. A `crossChainPermits`
   * window covers only the permit's actions. A windowed scope is salted as in
   * `saltMode: 'strict'`, unless `saltMode` is `'v1'`.
   */
  validUntil?: Date
  /**
   * Optional start of the swap window, earlier than `validUntil` and rounded
   * up to a whole second.
   */
  validAfter?: Date
}

interface SessionDefinition<
  TAbis extends readonly Abi[] = readonly Abi[],
  TChain extends Chain = Chain,
> {
  chain: TChain
  /**
   * Venue-scoped swap permissions. See {@link SwapScope}. Implies
   * `restrictToActions`, and is mutually exclusive with `fallback`.
   */
  swap?: SwapScope<TChain['id']>
  owners: OwnerSet
  permissions?: readonly [...PermissionsForAbis<TAbis>]
  /**
   * Cross-chain permits expanded by the SDK into matching
   * {@link Permit2ClaimPolicy} (claim-side) plus the scoped actions their
   * settlement needs. A session holding one is scoped to those actions (see
   * `fallback`).
   * See {@link CrossChainPermissionInput}. A permit naming `CCTP`, `OFT`,
   * `ECO_IE` or `LZ` needs `sdk.createSession`, which supplies the addresses
   * it pins from the orchestrator's `GET /chains`. To see every refusal at
   * once, each with a stable `code`, call `sdk.validateSession`
   * (or `validateSession` from `@rhinestone/sdk/smart-sessions`).
   */
  crossChainPermits?: readonly CrossChainPermissionInput[]
  /**
   * Raw scoped actions (target + selector + policies) for calls that can't be
   * addressed by the ABI-name `permissions` sugar. Scoped actions only.
   */
  actions?: readonly ScopedAction[]
  /**
   * Drop the wildcard intent-execution fallback so the session's explicit
   * permissions/actions are the ONLY ops it can run — any other (target,
   * selector) reverts. Requires at least one permission or action, and is
   * mutually exclusive with `fallback`. A session with `crossChainPermits`
   * is already scoped unless it sets `fallback`.
   */
  restrictToActions?: boolean
  /**
   * Add a wildcard action to a session holding a Permit2-layer
   * `crossChainPermits` entry. Without it, such a session is scoped to the
   * calls its settlement needs. Without `oneTimeUse` or the permit's
   * `preClaimOps: 'none'`, its ERC-1271 list also gets Permit2SenderPolicy,
   * which accepts a claim signature only when Permit2 presents it, so its
   * pre-claim calls are checked as executions. On a chain without that policy
   * such a session is refused with `PERMIT2_ROUTE_NEEDS_BOUND`.
   *
   * - `'intentExecution'`: the session key may also make the calls
   *   Rhinestone's intent-execution policy admits, with the permit's
   *   `maxAmount` (which then needs `oneTimeUse`) as a spending limit.
   *   That policy is set by Rhinestone and
   *   may admit more over time.
   * - `'sudo'`: the session key may call any contract, any function, with any
   *   arguments and native value.
   *
   * Either one reports `access.kind: 'open'`, admits a permit without `from`,
   * one naming `SAME_CHAIN` or one with a native `to` token, and leaves
   * intents free to take routes other than `ACROSS` and to fund them from any
   * asset. A scoped session settles cross-chain intents only (or, with
   * `swap`, same-chain intents funded from its sell tokens), and a
   * destination call or leftover sweep on the destination chain needs the
   * destination session to declare those actions or set a fallback. Refused with `FALLBACK_NOT_APPLICABLE` on a session
   * without a Permit2-layer permit, and with `restrictToActions` or `swap`.
   *
   * A recipient pin (`allowRecipientNotAccount: false`, the default, or a `to`
   * leg's `recipient`) then holds only for intents settled through `ACROSS`;
   * see `allowRecipientNotAccount`.
   */
  fallback?: 'intentExecution' | 'sudo'
  /**
   * Configure ERC-1271 signing. Omission is unrestricted for backwards
   * compatibility; use `disabled` to remove signing capability explicitly.
   */
  signing?: SessionSigning
  /**
   * Override one or more SmartSession policy addresses. Defaults to the latest
   * V2 deployments. Use to pin to V1 deployments for an account that already
   * has sessions enabled against them.
   */
  policyAddresses?: SessionPolicyAddresses
  /**
   * How a restricted session's salt is derived, which decides its permissionId.
   *
   * The permissionId is `keccak(validator, initData, salt)` — the actions are
   * not in it. On-chain, `enable` ADDS to the policy list rather than replacing
   * it, so two sessions for one signer that share a permissionId union: the
   * earlier one's actions stay authorised and the later restriction buys
   * nothing.
   *
   * - `'none'` (default) leaves the salt at `zeroHash`, which is what stored
   *   signatures already cover. Restricted sessions for one signer therefore
   *   share a permissionId.
   * - `'v1'` reproduces a session the 1.x SDK built: the salt hashes the
   *   actions in build order, and a permission-derived action's policies are
   *   emitted in 1.x's order rather than this one's. Both are digest inputs.
   *   A raw `actions` entry is left in the order you gave it, which is what
   *   1.x does with one too.
   * - `'strict'` hashes every field enabled under the permissionId — actions,
   *   ERC-1271 policies, ERC-7739 content and claim policies — with actions
   *   ordered by value.
   *
   * Opt-in: anything other than `'none'` moves the permissionId and digest, so
   * an existing session's stored signature no longer covers it. Unrestricted
   * sessions stay on `zeroHash` in every mode, except a `oneTimeUse` session.
   * A settlement-scoped session (a `crossChainPermits` entry naming an
   * IntentExecutor layer) is always salted as in `'strict'`; `'v1'` is rejected.
   * So is a `swap` scope with a window, unless `saltMode` is `'v1'`.
   *
   * An intent sends no enable data for a permissionId already enabled, so on
   * `zeroHash` an action window, like the session's other policies, may not
   * be installed when an intent enables the session. Use `'strict'` or a
   * fresh session key (`validateSession` warns with
   * `ACTION_WINDOW_SHARED_PERMISSION_ID`).
   */
  saltMode?: 'none' | 'v1' | 'strict'
  /**
   * Pins a one-time-use id on the session: the session settles at most
   * once per chain. Uses the deployed OneTimeUseIdPolicy for the session's chain
   * and contracts environment; on a chain without one, resolving the session
   * throws unless `policyAddresses.oneTimeUseId` is set, and so does preparing an
   * intent that uses the default on a chain without it. Use a fresh random id
   * per session. Every intent the SDK prepares for the session burns the id first
   * on each chain it settles on; the policy refuses any settlement that does not.
   * Intents must name an explicit source. A Permit2-route session needs a
   * claim policy pinning its arbiters, normally compiled from `crossChainPermits`;
   * without one it has no signing surface and a `signing` mode is rejected.
   * `validUntil` (a future Date; omit for never) bounds when the id can be
   * spent, and so every action in the session. Windows on permission
   * functions, raw `time-frame` actions, a `swap` scope or
   * `crossChainPermits` entries are their own time-frame policies and do not
   * change it.
   * Always salted as in `'strict'`; `saltMode: 'v1'` is rejected.
   */
  oneTimeUse?: { id: bigint; validUntil?: Date }
  /**
   * The account this session is for. Required when a `CCTP` cross-chain permit
   * leaves its recipient as the account (the default), since the pin is a
   * literal address in the bridge call.
   */
  account?: Address
}

type SessionInput<TAbis extends readonly Abi[] = readonly Abi[]> = Omit<
  SessionDefinition<TAbis>,
  'chain'
>

interface ResolvedERC7739Content {
  appDomainSeparator: Hex
  contentNames: readonly string[]
}

interface ResolvedPolicy {
  policy: Address
  initData: Hex
}

interface ResolvedERC7739Policies {
  allowedERC7739Content: readonly ResolvedERC7739Content[]
  erc1271Policies: readonly ResolvedPolicy[]
}

interface ResolvedAction {
  actionTargetSelector: Hex
  actionTarget: Address
  actionPolicies: readonly ResolvedPolicy[]
}

interface Session {
  chain: Chain
  owners: OwnerSet
  hasExplicitPermissions: boolean
  permissionId: Hex
  sessionValidator: Address
  sessionValidatorInitData: Hex
  salt: Hex
  erc7739Policies: ResolvedERC7739Policies
  actions: readonly ResolvedAction[]
  /** Compiled claim metadata used to sign settlements. Preserve it with resolved sessions; not a definition input. */
  claimPolicies: readonly Permit2ClaimPolicy[]
  /** The venue scope this session was built from. Metadata only — it lets the
   *  SDK derive the matching quoter pin when transacting with the session. */
  swap?: SwapScope
  /** The layers the session's cross-chain permit settles through. For a
   *  settlement-scoped permit, the layers kept, `ACROSS` included
   *  (`SAME_CHAIN_IE` adds no bridge filter); for a scoped Permit2 permit,
   *  `['ACROSS']`, which intents are limited to. With `fallback`, the Permit2 layers the permit lists
   *  (absent when it lists none), and intents exclude only the Permit2
   *  arbiters it does not name. Metadata only. */
  settlementLayers?: readonly CrossChainSettlementLayer[]
  /** The layers `settlementLayers: 'all'` left out of a settlement-scoped permit
   *  on the session's chain, each with the refusal that dropped it; the kept
   *  ones are in `settlementLayers`. Metadata only — it does not change the
   *  permission id. Absent on sessions without such a permit and on sessions
   *  stored before this field existed. */
  settlementCoverage?: SettlementCoverage
  /** A scoped Permit2-route session's `from` tokens per chain, each with the
   *  largest `maxAmount` of its legs (none if one leg sets none). Intents
   *  signed with the session take them as their source assets, capped at that
   *  amount: on a reusable session the whole lifetime cap, not what is left,
   *  which the chain enforces. Metadata only — it does not change the
   *  permission id. */
  permit2Sources?: readonly {
    readonly chain: Chain
    readonly token: Address
    readonly maxAmount?: bigint
  }[]
  /** Whether the session's key is held to its own actions (`'scoped'`) or keeps
   *  the wildcard fallback action (`'open'`), with a human-readable reason that
   *  is not a stable contract. Metadata only — it does not change the
   *  permission id. Absent on sessions stored before this field existed. */
  access?: SessionAccess
  /** Set on a session without `oneTimeUse` whose `crossChainPermits` entry
   *  sets `maxAmount` or `maxNativeFee` on its chain, making it a lifetime
   *  budget. Enabling the session again resets that budget, so
   *  `getSessionDetails` refuses one that is already enabled unless you pass
   *  `allowBudgetReset`; it finds the
   *  budget in the session's actions too, so a stored session without this
   *  field is still checked, as is a hand-written rule of the same cap shape.
   *  Metadata only — it does not change the
   *  permission id. */
  lifetimeBudget?: true
  /** A one-time-use session's id and policy; each intent burns the id. */
  oneTimeUse?: { readonly id: bigint; readonly policy: Address }
}

interface ModuleInput {
  type: ModuleType
  address: Address
  initData?: Hex
  deInitData?: Hex
  additionalContext?: Hex
}

/**
 * Social recovery configuration.
 *
 * Guardians can rotate the account's validator configuration without the
 * current owner's approval, and there is no timelock. Prefer several trusted
 * guardians with a `threshold` above 1.
 */
interface Recovery {
  guardians: Account[]
  /** Guardian signatures required to recover. Defaults to `1`. */
  threshold?: number
}

/** Managed EVM account configuration used by the existing EVM account engine. */
interface EvmAccountConfig {
  account?: AccountProviderConfig
  owners?: OwnerSet
  sessions?: {
    enabled: boolean
    module?: Address
    compatibilityFallback?: Address
  }
  recovery?: Recovery
  eoa?: Account
  modules?: ModuleInput[]
  initData?:
    | {
        address: Address
        factory: Address
        factoryData: Hex
        intentExecutorInstalled: boolean
      }
    | {
        address: Address
      }
  address?: never
}

/** Address-only EVM destination without management or signing authority. */
interface EvmReceiverAccountConfig {
  address: Address
  account?: never
  owners?: never
  sessions?: never
  recovery?: never
  eoa?: never
  modules?: never
  initData?: never
}

/**
 * Authority of a managed Solana account: an ECDSA key, or a passkey registered
 * as the Swig's secp256r1 authority.
 */
type SolanaOwner =
  | { type: 'ecdsa'; account: Account }
  | { type: 'passkey'; account: WebAuthnAccount }

/**
 * Managed Solana account: a Swig whose root is `owner`.
 *
 * The wallet is independent from any EVM entry in the composite account. With
 * only an `owner`, the SDK derives the Swig from the owner's public key: the
 * same owner always yields the same Swig, in development and production. An
 * ECDSA owner must then be a viem local account (such as `privateKeyToAccount`),
 * which carries its public key. Another key as `owner` derives another Swig, so
 * name an existing Swig with `swig` to use it with another key;
 * `account.config.solana.swig` holds the derived one. The derived Swig is never
 * the one a managed EVM account pairs with, so it makes plain deliveries only,
 * without EVM destination calls.
 * A Swig that does not exist yet is created with `account.deploy('solana', solanaChain)`.
 */
interface SolanaManagedAccountConfig {
  owner: SolanaOwner
  /**
   * Swig state account of an existing Swig: one minted with
   * `createSolanaSwigId()`, or, for EVM destination calls, the Swig derived
   * from the managed EVM account. Omit it to use the Swig derived from
   * `owner`. Its asset-holding wallet PDA is derived, so never pass a wallet,
   * such as the address `getAddress('solana')` returns.
   */
  swig?: SolanaAddress
  address?: never
}

/** Backwards-compatible name for a managed Solana account. */
type SolanaStandaloneAccountConfig = SolanaManagedAccountConfig

/** Address-only Solana destination without spending authority. */
interface SolanaReceiverAccountConfig {
  address: SolanaAddress
  owner?: never
  swig?: never
}

type EvmAccountEntry = EvmAccountConfig | EvmReceiverAccountConfig
type SolanaAccountConfig =
  | SolanaManagedAccountConfig
  | SolanaReceiverAccountConfig

/** Independent EVM and Solana account entries. At least one VM is required. */
type RhinestoneAccountConfig =
  | Readonly<{ evm: EvmAccountEntry; solana?: SolanaAccountConfig }>
  | Readonly<{ evm?: EvmAccountEntry; solana: SolanaAccountConfig }>

interface ApiKeyAuth {
  mode: 'apiKey'
  apiKey: string
}

interface JwtAuth {
  mode: 'experimental_jwt'
  /** Static access token, or async getter for refreshable tokens. */
  accessToken: string | (() => Promise<string>)
  /**
   * Called when preparing a sponsored transaction, before it is quoted, so it
   * runs for quotes that are never submitted. Receives the approval input —
   * the quote request under the `sdk-3.0.0-caucasus` contract,
   * with CAIP-2 chain ids — and must return a signed intent_extension_token
   * JWT whose sponsorship digest covers it. Submission never calls it again.
   * A request outside the contract fails with
   * `UnsupportedSponsorshipApprovalError` before this is called.
   */
  getIntentExtensionToken?: (
    intentInput: SerializedIntentInput,
  ) => Promise<string>
}

type AuthConfig = ApiKeyAuth | JwtAuth

interface RhinestoneSDKConfigBase {
  provider?: ProviderConfig
  bundler?: BundlerConfig
  paymaster?: PaymasterConfig
  /**
   * Where and how to reach Hyperliquid, for the reads that resolve a
   * `hyperCore` transaction option and back `getPerpMarket` and friends.
   * Defaults to Hyperliquid mainnet over the global `fetch`.
   */
  hyperliquid?: HyperliquidConfig
  /**
   * @internal
   * Optional orchestrator URL override for internal testing - do not use
   */
  endpointUrl?: string
  /**
   * @internal
   * Optional intent executor address override for internal testing - do not use
   */
  useDevContracts?: boolean
  /**
   * Optional custom headers sent with every orchestrator request.
   */
  headers?: Record<string, string>
}

type RhinestoneSDKConfig = RhinestoneSDKConfigBase & {
  /** Authentication for orchestrator requests. Top-level `apiKey` is not accepted. */
  auth: AuthConfig
}

/** EVM invocation context used by existing call builders and helpers. */
type RhinestoneConfig = EvmAccountConfig &
  Partial<RhinestoneSDKConfig> & {
    /** @internal Resolved auth provider — set by RhinestoneSDK, not by users. */
    _authProvider?: AuthProvider
  }

type TokenSymbol = 'ETH' | 'WETH' | 'USDC' | 'USDT' | 'USDT0'

interface CalldataInput {
  to: Address
  data?: Hex
  value?: bigint
}

interface CallResolveContext {
  config: RhinestoneConfig
  chain: Chain
  accountAddress: Address
}

interface LazyCallInput {
  resolve: (
    context: CallResolveContext,
  ) => Promise<CalldataInput | CalldataInput[]>
}

type CallInput = CalldataInput | LazyCallInput

interface Call {
  to: Address
  data: Hex
  value: bigint
}

type SourceCallProvidedFunds = {
  token: Address
  amount: bigint
}

type SourceCallInput = CallInput & {
  provides?: SourceCallProvidedFunds[]
}

type OwnerSignerSet =
  | {
      type: 'owner'
      kind: 'ecdsa'
      accounts: Account[]
      module?: Address
    }
  | {
      type: 'owner'
      kind: 'quorum'
      accounts: Account[]
    }
  | {
      type: 'owner'
      kind: 'passkey'
      accounts: WebAuthnAccount[]
      module?: Address
    }
  | {
      type: 'owner'
      kind: 'multi-factor'
      validators: (
        | {
            type: 'ecdsa'
            id: number | Hex
            accounts: Account[]
          }
        | {
            type: 'passkey'
            id: number | Hex
            accounts: WebAuthnAccount[]
          }
      )[]
      module?: Address
    }

interface SessionEnableData {
  userSignature: Hex
  hashesAndChainIds: {
    chainId: bigint
    sessionDigest: Hex
  }[]
  sessionToEnableIndex: number
}

interface ChainSessionConfig {
  session: Session
  enableData?: SessionEnableData
}

interface SingleSessionSignerSet {
  type: 'session'
  session: Session
  enableData?: SessionEnableData
}

interface PerChainSessionSignerSet {
  type: 'session'
  sessions: Record<number, ChainSessionConfig>
}

type SessionSignerSet = SingleSessionSignerSet | PerChainSessionSignerSet

/**
 * Signs with the account's recovery guardians instead of its owners.
 *
 * Only valid for UserOperations: the social recovery validator rejects
 * ERC-1271 signatures and the intent flow entirely, and it accepts a single
 * `execute` call targeting an installed validator.
 */
interface GuardiansSignerSet {
  type: 'guardians'
  guardians: Account[]
}

type SignerSet = OwnerSignerSet | SessionSignerSet | GuardiansSignerSet

type Sponsorship =
  | boolean
  | {
      gas: boolean
      bridging: boolean
      swaps: boolean
      /**
       * Sponsor the Rhinestone protocol fee (`protocolFees`) from the
       * integrator's sponsorship balance instead of charging the user, without
       * the sponsorship surcharge. Defaults to `false` in the object form; the
       * `sponsored: true` shorthand enables it along with the other categories.
       */
      protocolFees?: boolean
    }

/**
 * Top-level fields of the flat transaction shape, replaced by the nested
 * `source` and `destination`. Each is refused by name at runtime too.
 */
interface ObsoleteTransactionFields {
  /** Replaced by `destination.chain`; `source.chain` defaults to it. */
  chain?: never
  /** Replaced by `destination.chain`. */
  targetChain?: never
  /** Replaced by `source.chain`. A transaction spends from one source. */
  sourceChains?: never
  /** Replaced by `source.token` and `source.maxAmount`. */
  sourceAssets?: never
  /** Replaced by `source.token`. */
  sourceTokens?: never
  /** Replaced by `source.calls`, which run on the source chain. */
  sourceCalls?: never
  /** Replaced by `source.auxiliaryFunds`, in `source.token`. */
  auxiliaryFunds?: never
  /** Replaced by `destination.token` and `destination.amount`. */
  tokenRequests?: never
  /** Replaced by `destination.recipient`. */
  recipient?: never
  /** Replaced by `destination.calls`. */
  calls?: never
  /** Replaced by `destination.gasLimit`. */
  gasLimit?: never
  /** Replaced by `destination.hyperCore`. */
  hyperCore?: never
  /** Replaced by `destination.instructions`. */
  instructions?: never
  /** Replaced by `destination.addressLookupTables`. */
  addressLookupTables?: never
  /** Replaced by `destination.authority`. */
  authority?: never
}

/**
 * The one chain and token an EVM-origin transaction spends.
 *
 * Omit `chain` to spend on the destination chain; a cross-chain transaction
 * names it. The token is an address on that chain — the SDK neither resolves
 * symbols nor searches other chains or tokens for funds.
 */
interface TransactionSource {
  /** The chain to spend on. Defaults to `destination.chain`. */
  chain?: Chain
  /** The token to spend, as an address on the source chain. */
  token: Address
  /**
   * Most of `token` the route may take from the account's balance, in base
   * units. Omit for no cap.
   */
  maxAmount?: bigint
  /**
   * Extra `token` balance, in base units, that the source can count on beyond
   * what it holds, such as funds arriving before the claim. Positive when set.
   */
  auxiliaryFunds?: bigint
  /**
   * Calls to run on the source chain before the claim, covered by the user's
   * signature. A call's `provides` must name `token`; those amounts add to
   * `auxiliaryFunds`.
   */
  calls?: SourceCallInput[]
}

/** A {@link TransactionSource} that names its chain, as a cross-chain transaction must. */
type CrossChainTransactionSource = TransactionSource & { chain: Chain }

/**
 * The token a delivery asks for: `token` alone takes everything the source
 * yields, and `token` with `amount` asks for exactly that amount. Omit both for
 * an execution that delivers nothing.
 */
type TransactionDelivery<Token extends string> =
  | {
      /** The token to receive, as an address on the destination chain. */
      token: Token
      /** Exact amount of `token` to receive, in base units. Omit to receive the most the source yields. */
      amount?: bigint
    }
  | { token?: undefined; amount?: undefined }

/** Destination-only fields that do not apply to a destination kind. */
interface ForeignDestinationFields {
  hyperCore?: never
  instructions?: never
  addressLookupTables?: never
  authority?: never
}

/** Where an EVM transaction lands: a token, calls, or both, on an EVM chain. */
type EvmTransactionDestination = TransactionDelivery<Address> &
  ForeignDestinationFields & {
    /** The EVM chain to deliver to and execute on. */
    chain: Chain
    /**
     * Who receives `token`. Omit to deliver to the account itself; a
     * recipient cannot run `calls`.
     */
    recipient?: EvmAccountConfig | Address
    /** Calls the account runs on `chain` once the delivery lands, in order. */
    calls?: CallInput[]
    /** Gas limit for `calls`. */
    gasLimit?: bigint
  }

/** A HyperCore venue: a delivery, a HyperCore action, and settlement calls. */
type HyperCoreTransactionDestination = TransactionDelivery<NonEvmAddress> &
  Omit<ForeignDestinationFields, 'hyperCore'> & {
    /** `hyperCorePerp` or `hyperCoreSpot`. */
    chain: HyperCoreChain
    recipient?: EvmAccountConfig | Address
    /** HyperEVM calls that settle the HyperCore action. */
    calls?: CallInput[]
    /** Gas limit for `calls`. */
    gasLimit?: bigint
    /**
     * What this transaction does on HyperCore: `openPerp`, `closePerp`, or a
     * raw `action`.
     *
     * `openPerp` and `closePerp` are resolved while the transaction is
     * prepared — the asset index, the price and size grids, and the mark to
     * price against are read from Hyperliquid then, because the action has to
     * be concrete before the quote commits to it.
     */
    hyperCore?: HyperCoreOptions
  }

/** A Tron or Stellar delivery. The account holds no identity there, so it names a recipient. */
interface NonEvmTransactionDestination extends ForeignDestinationFields {
  chain: TronChain | StellarChain
  /** The token to receive, in the chain's native address format. */
  token: NonEvmAddress
  /** Exact amount of `token` to receive, in base units. Omit to receive the most the source yields. */
  amount?: bigint
  /** Who receives `token`, in the chain's native address format. */
  recipient: NonEvmAddress
  calls?: never
  gasLimit?: never
}

/** A delivery from EVM to Solana. */
interface SolanaDeliveryTransactionDestination
  extends ForeignDestinationFields {
  chain: SolanaChain
  /** The SPL mint (or native SOL) to receive. */
  token: SolanaAddress
  /** Exact amount of `token` to receive, in base units. Omit to receive the most the source yields. */
  amount?: bigint
  /** Who receives `token`. Defaults to the account's Solana address. */
  recipient?: SolanaAddress
  calls?: never
  gasLimit?: never
}

/**
 * Where an EVM-origin transaction lands. Narrow on `chain` for the fields each
 * destination takes.
 */
type TransactionDestination =
  | EvmTransactionDestination
  | HyperCoreTransactionDestination
  | NonEvmTransactionDestination
  | SolanaDeliveryTransactionDestination

/** Options every EVM-origin transaction takes. */
interface EvmTransactionOptions extends ObsoleteTransactionFields {
  signers?: SignerSet
  /**
   * Requested sponsorship. A transaction that delivers nothing may omit
   * `source` only when gas is sponsored; the orchestrator decides what it
   * actually covers and refuses the rest.
   */
  sponsored?: Sponsorship
  eip7702InitSignature?: Hex
  appFees?: AppFeeRate
  /**
   * Rhinestone protocol fee rate in basis points of the input value (0–10000 =
   * 0–100%). Collected alongside `appFees` in one batched transfer and always
   * accrues to Rhinestone. Sponsor it via `sponsored.protocolFees` to charge
   * the integrator's sponsorship balance instead of the user.
   */
  protocolFees?: ProtocolFeeRate
  settlementLayers?: SettlementLayerFilter
  /**
   * Restricts which swap venues may serve this transaction's swaps. Use it to
   * keep a swap on the venue an on-chain smart-session policy is scoped to —
   * the orchestrator otherwise picks the venue after the session is signed, and
   * a route through a venue the session does not permit is rejected on-chain.
   * Omit for any venue the chain supports. An EMPTY filter is not the same as
   * omitting it: `{ include: [] }` (or an exclude covering every venue) means no
   * venue may serve the swap, and the request fails rather than falling back to
   * an unconstrained route.
   */
  quoters?: SwapQuoterFilter
  experimental_accountOverride?: {
    setupOps?: {
      to: Address
      data: Hex
    }[]
  }
}

/**
 * A transaction that lands on an EVM chain, funded from the managed EVM
 * account.
 *
 * `source` is required for a delivery, and for any execution that is not
 * gas-sponsored. Without `source.chain` it spends on the destination chain.
 */
interface EvmTransaction extends EvmTransactionOptions {
  source?: TransactionSource
  destination: EvmTransactionDestination
  /**
   * Absolute unix timestamp (seconds) overriding the on-chain fill deadline
   * (default 2 min). The orchestrator decides which routes can honour it; one
   * that cannot is refused with a `422` `INVALID_CUSTOM_DEADLINE` rather than
   * ignored. Must be between
   * `now + 120s` and `now + 86400s` (24h); out-of-range values are rejected
   * by the orchestrator with a `400`. When honored, the quoted `expiresAt`
   * and the bundle claim/nonce expiry track this value automatically.
   */
  customDeadline?: number
}

/**
 * A HyperCore action, delivery or both, funded from an EVM chain. HyperCore
 * hosts no account, so the source names its chain.
 */
interface HyperCoreTransaction extends EvmTransactionOptions {
  source: CrossChainTransactionSource
  destination: HyperCoreTransactionDestination
  customDeadline?: never
}

/** A delivery to Tron or Stellar, funded from an EVM chain. */
interface CrossChainNonEvmTransaction extends EvmTransactionOptions {
  source: CrossChainTransactionSource
  destination: NonEvmTransactionDestination
  customDeadline?: never
}

/** A delivery to Solana, funded from an EVM chain. */
interface CrossChainSolanaTransaction extends EvmTransactionOptions {
  source: CrossChainTransactionSource
  destination: SolanaDeliveryTransactionDestination
  customDeadline?: never
}

/**
 * The Solana token a Solana-origin transaction spends, on one cluster, with an
 * optional ceiling on how much of it the wallet may debit.
 *
 * The ceiling is the most the route may take from the wallet in that token,
 * not the amount delivered. With a destination amount the route is exact-out
 * and must fit under it; without one the route spends the smaller of the
 * balance and the ceiling. A quote whose source input exceeds the ceiling is
 * refused before anything is signed.
 *
 * @remarks
 * For native SOL the wallet's rent-exempt reserve is never spendable, so
 * spending the whole balance or a ceiling takes at most the lamports above it.
 */
interface SolanaTransactionSource {
  /** The cluster to spend on. Defaults to `destination.chain`. */
  chain?: SolanaChain
  /**
   * The SPL mint, or `11111111111111111111111111111111` for native SOL where
   * the transaction allows it.
   */
  token: SolanaAddress
  /** Most of `token` the wallet may debit, in base units. Omit for no ceiling. */
  maxAmount?: bigint
  auxiliaryFunds?: never
  calls?: never
}

/** Fields no Solana-origin transaction takes. */
interface SolanaOriginExcludedFields extends ObsoleteTransactionFields {
  signers?: never
  customDeadline?: never
  settlementLayers?: never
  quoters?: never
  experimental_accountOverride?: never
}

/**
 * Requested sponsorship, in the same shape an EVM transaction takes. Which
 * categories a Solana route actually bills is the orchestrator's decision — it
 * serves what it can cover and refuses the rest by name.
 */
type SolanaSponsorship = Sponsorship

/**
 * One same-chain SPL transfer from a managed Solana account.
 *
 * `source.token` names the mint the transfer sends, which must be
 * `destination.token`; only SPL mints are supported, and native SOL is refused
 * before anything is quoted. Omit `destination.amount` to send the whole
 * balance of the mint, or up to `source.maxAmount`.
 */
interface SameChainSolanaTransaction extends SolanaOriginExcludedFields {
  source: SolanaTransactionSource
  destination: ForeignDestinationFields & {
    chain: SolanaChain
    /** The SPL mint to send, the same as `source.token`. */
    token: SolanaAddress
    /** Amount of the mint to send, in base units. Omit to send the whole balance. */
    amount?: bigint
    /** The Solana wallet that receives the mint. */
    recipient: SolanaAddress
    calls?: never
    gasLimit?: never
  }
  appFees?: AppFeeRate
  protocolFees?: ProtocolFeeRate
  sponsored?: SolanaSponsorship
  eip7702InitSignature?: never
}

/**
 * One cross-chain delivery funded from a managed Solana account: spend an SPL
 * mint or native SOL on a Solana cluster, receive a token on an EVM chain.
 *
 * `source` names the cluster and token explicitly — the route spends exactly
 * one source token. Omit `destination.amount` to spend the whole balance of
 * that token, or up to `source.maxAmount`. Omit `destination.recipient` to
 * deliver to the account's own EVM address. An account with no EVM entry has
 * none, so it must name a recipient.
 *
 * `destination.calls` run on the account's own EVM account once the delivery
 * lands, which needs an EVM entry and no explicit recipient.
 */
interface CrossChainSolanaOriginTransaction extends SolanaOriginExcludedFields {
  source: SolanaTransactionSource & { chain: SolanaChain }
  destination: ForeignDestinationFields & {
    /** The EVM chain to deliver to. */
    chain: Chain
    /** The token to receive, as an address on `chain`. */
    token: Address
    /** Exact amount of `token` to receive, in base units. Omit to receive the most the source yields. */
    amount?: bigint
    recipient?: Address
    /**
     * Calls the account's EVM account runs on `chain` after the delivery
     * lands, in order. The quote then also asks the EVM account to sign them,
     * and to sign any EIP-7702 delegation it needs there.
     */
    calls?: CallInput[]
    /** Gas limit for `calls`. */
    gasLimit?: bigint
  }
  /**
   * The init signature an EIP-7702 account needs to run `destination.calls`,
   * from `signEip7702InitData()`.
   */
  eip7702InitSignature?: Hex
  appFees?: AppFeeRate
  protocolFees?: ProtocolFeeRate
  sponsored?: SolanaSponsorship
}

/**
 * Solana instructions run out of a managed Solana account's own wallet, on the
 * cluster the account holds them on.
 *
 * The wallet executes the instructions, so the destination names no token and
 * no recipient: a payee is encoded inside the instructions themselves. A
 * gas-sponsored execution needs no `source`; otherwise `source.token` names the
 * SPL mint or native SOL the execution's charge is paid in.
 */
interface SameChainSolanaInstructionsTransaction
  extends SolanaOriginExcludedFields {
  source?: Omit<SolanaTransactionSource, 'maxAmount'> & { maxAmount?: never }
  destination: {
    chain: SolanaChain
    /** The instructions to run, in order. Between 1 and 32. */
    instructions: readonly SolanaInstructionInput[]
    /**
     * Address lookup tables the instructions resolve accounts through, base58,
     * as Jupiter's `/swap-instructions` returns them. At most 8.
     */
    addressLookupTables?: readonly string[]
    token?: never
    amount?: never
    recipient?: never
    authority?: never
    calls?: never
    gasLimit?: never
    hyperCore?: never
  }
  sponsored?: SolanaSponsorship
  appFees?: never
  protocolFees?: never
  eip7702InitSignature?: never
}

/**
 * What a Swig authority role may do:
 *
 * - `all` — every action: spend, run instructions, and add or remove the
 *   Swig's non-root authorities.
 * - `allButManageAuthority` — spend and run instructions, but never add or
 *   remove an authority.
 * - `manageAuthority` — add and remove the Swig's non-root authorities, but
 *   never spend or run instructions. It can grant `all` to any key, so treat
 *   it as takeover power over the wallet, not as a limited or add-only right.
 */
type SolanaAuthorityPermission =
  | 'all'
  | 'allButManageAuthority'
  | 'manageAuthority'

/**
 * A key on a Swig role, named by its SEC1-compressed public key (33 bytes,
 * lowercase hex):
 *
 * - `passkey` — a P-256 key. `addPasskey` and `removePasskey` build it from a
 *   viem WebAuthn account or any P-256 key encoding.
 * - `ecdsa` — a secp256k1 public key, never an EVM address. An account acting
 *   through it is configured with `{ type: 'ecdsa', account }` whose address
 *   derives from this key. `addEcdsaKey` and `removeEcdsaKey` build it.
 */
type SolanaAuthorityKey =
  | { type: 'passkey'; publicKey: Hex }
  | { type: 'ecdsa'; publicKey: Hex }

/**
 * A change to a managed Solana account's Swig authorities: add a passkey or
 * ECDSA key with a permission, or remove one by its key. Build it with
 * `addPasskey`, `addEcdsaKey`, `removePasskey` or `removeEcdsaKey` from
 * `@rhinestone/sdk/solana`.
 */
type SolanaAuthorityChange =
  | {
      action: 'add'
      key: SolanaAuthorityKey
      permission: SolanaAuthorityPermission
    }
  | { action: 'remove'; key: SolanaAuthorityKey; permission?: never }

/**
 * Whether a Swig authority change is already in place, from
 * `getAuthorityStatus`:
 *
 * - `applied` — an add: a role carries the key with exactly the requested
 *   permission, on `roleId`. A remove: no role carries the key.
 * - `notApplied` — an add: no role carries the key. A remove: a removable role
 *   still carries it.
 * - `conflict` — an add only: a role (`roleId`) carries the key with another
 *   permission, or one the orchestrator could not read (`permission` absent).
 *   Never treat it as ready.
 */
type SolanaAuthorityStatus =
  | { status: 'applied'; roleId?: number }
  | { status: 'notApplied' }
  | {
      status: 'conflict'
      roleId: number
      permission?: SolanaAuthorityPermission
    }

/**
 * Adds or removes a passkey or ECDSA key on a managed Solana account's Swig, on
 * the cluster the Swig lives on. One change per transaction.
 *
 * The configured owner signs the change, and must sit on a role holding `All`
 * or `ManageAuthority`. The change is always gas-sponsored and billed to the
 * integrator's sponsorship, like `deploy('solana', …)`, so it names no
 * `source`; the sponsor also funds the rent a new role locks, and a removal
 * returns it to the wallet.
 *
 * Granting `manageAuthority` or `all` hands over control of the wallet: either
 * can add a key with `all`.
 *
 * The orchestrator refuses a change the Swig's current roles do not allow —
 * adding a key already present, removing a missing key, the root role, or the
 * last role able to manage authorities — with
 * `SolanaAuthorityChangeRefusedError` from `@rhinestone/sdk/errors`.
 */
interface SameChainSolanaAuthorityTransaction
  extends SolanaOriginExcludedFields {
  source?: never
  destination: {
    chain: SolanaChain
    /** The change to make, from `addPasskey`, `addEcdsaKey`, `removePasskey` or `removeEcdsaKey`. */
    authority: SolanaAuthorityChange
    token?: never
    amount?: never
    recipient?: never
    instructions?: never
    addressLookupTables?: never
    calls?: never
    gasLimit?: never
    hyperCore?: never
  }
  sponsored?: never
  appFees?: never
  protocolFees?: never
  eip7702InitSignature?: never
}

interface UserOperationTransaction {
  calls: CallInput[]
  gasLimit?: bigint
  signers?: SignerSet
  chain: Chain
}

/** Transactions funded from a managed EVM account. */
type EvmOriginTransaction =
  | EvmTransaction
  | HyperCoreTransaction
  | CrossChainNonEvmTransaction
  | CrossChainSolanaTransaction

/**
 * An intent transaction: a `destination` to reach, and the one `source` that
 * funds it.
 */
type Transaction =
  | EvmOriginTransaction
  | SameChainSolanaTransaction
  | SameChainSolanaInstructionsTransaction
  | SameChainSolanaAuthorityTransaction
  | CrossChainSolanaOriginTransaction

type RequiredAccountBranch<
  C extends RhinestoneAccountConfig,
  Vm extends 'evm' | 'solana',
> = [C] extends [Readonly<Record<Vm, infer Branch>>] ? Branch : never

type ManagedEvmTransactions<C extends RhinestoneAccountConfig> = [
  RequiredAccountBranch<C, 'evm'>,
] extends [never]
  ? never
  : [RequiredAccountBranch<C, 'evm'>] extends [EvmAccountConfig]
    ? EvmOriginTransaction
    : never

type RestrictedSolanaDelivery = Omit<
  CrossChainSolanaOriginTransaction,
  'destination' | 'eip7702InitSignature'
> & {
  destination: Omit<
    CrossChainSolanaOriginTransaction['destination'],
    'calls' | 'gasLimit'
  > & { calls?: never; gasLimit?: never }
  eip7702InitSignature?: never
}

type WithDeliveryRecipient<T extends { destination: object }> = Omit<
  T,
  'destination'
> & { destination: T['destination'] & { recipient: Address } }

type SolanaDeliveryFor<C extends RhinestoneAccountConfig> = [
  RequiredAccountBranch<C, 'evm'>,
] extends [never]
  ? WithDeliveryRecipient<RestrictedSolanaDelivery>
  : [RequiredAccountBranch<C, 'evm'>] extends [EvmAccountConfig]
    ? CrossChainSolanaOriginTransaction
    : [RequiredAccountBranch<C, 'evm'>] extends [EvmReceiverAccountConfig]
      ? RestrictedSolanaDelivery
      : WithDeliveryRecipient<RestrictedSolanaDelivery>

type ManagedSolanaTransactions<C extends RhinestoneAccountConfig> = [
  RequiredAccountBranch<C, 'solana'>,
] extends [never]
  ? never
  : [RequiredAccountBranch<C, 'solana'>] extends [SolanaManagedAccountConfig]
    ?
        | SameChainSolanaTransaction
        | SameChainSolanaInstructionsTransaction
        | SameChainSolanaAuthorityTransaction
        | SolanaDeliveryFor<C>
    : never

/** Transactions available from every definitely managed source VM. */
type AccountTransaction<C extends RhinestoneAccountConfig> =
  | ManagedEvmTransactions<C>
  | ManagedSolanaTransactions<C>

export type {
  AccountProviderConfig,
  AccountTransaction,
  AccountType,
  Action,
  ApiKeyAuth,
  ArgPolicyExpression,
  AuthConfig,
  BundlerConfig,
  Call,
  CalldataInput,
  CallInput,
  CallResolveContext,
  ChainSessionConfig,
  ClosePerpRequest,
  CrossChainPermissionInput,
  CrossChainPermit,
  CrossChainSettlementLayer,
  DroppedSettlementLayer,
  SessionAccess,
  SettlementCoverage,
  StableSwapFloor,
  ENSValidatorConfig,
  EoaAccount,
  EvmAccountConfig,
  EvmAccountEntry,
  EvmReceiverAccountConfig,
  FallbackAction,
  FromLeg,
  GuardiansSignerSet,
  HcaAccount,
  HyperCoreOptions,
  HyperliquidConfig,
  JwtAuth,
  KernelAccount,
  LazyCallInput,
  ModuleInput,
  ModuleType,
  MultiFactorValidatorConfig,
  NexusAccount,
  OpenPerpRequest,
  OwnableValidatorConfig,
  OwnerSet,
  ParamConstraint,
  PaymasterConfig,
  PerChainSessionSignerSet,
  Permission,
  PermissionFunctionConfig,
  PermissionsForAbis,
  Permit2ClaimPolicy,
  Policy,
  ProviderConfig,
  QuorumOwner,
  QuorumValidatorConfig,
  Recovery,
  ResolvedAction,
  ResolvedERC7739Content,
  ResolvedERC7739Policies,
  ResolvedPolicy,
  RhinestoneAccountConfig,
  RhinestoneConfig,
  RhinestoneSDKConfig,
  SafeAccount,
  ScopedAction,
  Session,
  SessionDefinition,
  SessionEnableData,
  SessionInput,
  SessionPolicyAddresses,
  SessionSignerSet,
  SessionSigning,
  SessionSigningContent,
  SignerSet,
  SolanaAccountConfig,
  SolanaAuthorityChange,
  SolanaAuthorityKey,
  SolanaAuthorityPermission,
  SolanaAuthorityStatus,
  SolanaManagedAccountConfig,
  SolanaOwner,
  SolanaReceiverAccountConfig,
  SolanaTransactionSource,
  SolanaStandaloneAccountConfig,
  SingleSessionSignerSet,
  SourceCallInput,
  SourceCallProvidedFunds,
  Sponsorship,
  StartaleAccount,
  SwapQuoter,
  SwapQuoterFilter,
  SwapScope,
  TokenSymbol,
  ToLeg,
  CrossChainNonEvmTransaction,
  CrossChainSolanaOriginTransaction,
  CrossChainSolanaTransaction,
  EvmOriginTransaction,
  EvmTransaction,
  EvmTransactionDestination,
  HyperCoreTransaction,
  HyperCoreTransactionDestination,
  NonEvmTransactionDestination,
  SolanaDeliveryTransactionDestination,
  TransactionDestination,
  TransactionSource,
  SameChainSolanaAuthorityTransaction,
  SameChainSolanaInstructionsTransaction,
  SameChainSolanaTransaction,
  Transaction,
  UniversalActionPolicyParamCondition,
  UserOperationTransaction,
  WebauthnValidatorConfig,
}
