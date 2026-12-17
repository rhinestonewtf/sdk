import type { Address, Hex } from 'viem'

/**
 * Time in force.
 *
 * `Ioc` fills what it can and cancels the rest, which is how a market order is
 * expressed here — Hyperliquid has no market order type. `Alo` is post-only,
 * `Gtc` rests on the book.
 */
type HyperCoreTimeInForce = 'Alo' | 'Ioc' | 'Gtc'

/** A plain limit order. */
interface HyperCoreLimitOrderType {
  limit: { tif: HyperCoreTimeInForce }
}

/** A take-profit or stop-loss order, triggered at `triggerPx`. */
interface HyperCoreTriggerOrderType {
  trigger: {
    isMarket: boolean
    /** Trigger price, as a plain decimal string. */
    triggerPx: string
    /** Take-profit or stop-loss. */
    tpsl: 'tp' | 'sl'
  }
}

/** Limit or trigger conditions for a Hyperliquid order. */
type HyperCoreOrderType = HyperCoreLimitOrderType | HyperCoreTriggerOrderType

/** One order, in Hyperliquid's wire shape. */
interface HyperCoreOrder {
  /**
   * Asset index — an index, not a ticker. Perps use the position in the `meta`
   * universe, spot uses `10000 + index` from `spotMeta`; an index resolved
   * against the wrong universe places a valid order in the wrong market.
   */
  a: number
  /** Buy (`true`) or sell (`false`). */
  b: boolean
  /**
   * Limit price, as a plain decimal string. At most 5 significant figures and
   * at most `6 - szDecimals` decimals for a perp; Hyperliquid refuses the rest.
   */
  p: string
  /** Size in units of the asset, to at most the asset's `szDecimals`. */
  s: string
  /** Reduce-only. Set to `true` when closing a position. */
  r: boolean
  t: HyperCoreOrderType
  /** Client order ID, as 128-bit hex, echoed by the exchange on fills. */
  c?: Hex
}

/** Place one or more orders. */
interface HyperCoreOrderAction {
  type: 'order'
  orders: HyperCoreOrder[]
  /** `na` for a plain order; the TP/SL groupings bracket a position. */
  grouping: 'na' | 'normalTpsl' | 'positionTpsl'
  /** Builder fee recipient and rate, in tenths of a basis point. */
  builder?: { b: Address; f: number }
}

/** Cancel resting orders by order id. */
interface HyperCoreCancelAction {
  type: 'cancel'
  cancels: { a: number; o: number }[]
  f?: boolean
}

/** Cancel resting orders by client order id. */
interface HyperCoreCancelByCloidAction {
  type: 'cancelByCloid'
  cancels: { asset: number; cloid: Hex }[]
  f?: boolean
}

/** Replace a resting order. */
interface HyperCoreModifyAction {
  type: 'modify'
  oid: number | string
  order: HyperCoreOrder
  /**
   * Place the replacement even if the cancel failed. Omit it for the default —
   * Hyperliquid rejects an action encoded with `a: false`, so there is no false
   * value to pass.
   */
  a?: true
}

/** Replace several resting orders. */
interface HyperCoreBatchModifyAction {
  type: 'batchModify'
  modifies: { oid: number | string; order: HyperCoreOrder }[]
  a?: true
}

/** Switch an asset between cross and isolated margin, and set its leverage. */
interface HyperCoreUpdateLeverageAction {
  type: 'updateLeverage'
  asset: number
  /** Cross margin (`true`) or isolated (`false`). */
  isCross: boolean
  /** New leverage, capped by the asset's maximum. Does not resize an open position. */
  leverage: number
}

/** Add or remove isolated margin on an open position. */
interface HyperCoreUpdateIsolatedMarginAction {
  type: 'updateIsolatedMargin'
  asset: number
  isBuy: boolean
  /** Margin to add (positive) or remove (negative), in USDC with 6 decimals. */
  ntli: number
}

/** A Hyperliquid L1 action, passed through as Hyperliquid defines it. */
type HyperCoreAction =
  | HyperCoreOrderAction
  | HyperCoreCancelAction
  | HyperCoreCancelByCloidAction
  | HyperCoreModifyAction
  | HyperCoreBatchModifyAction
  | HyperCoreUpdateLeverageAction
  | HyperCoreUpdateIsolatedMarginAction

export type {
  HyperCoreAction,
  HyperCoreBatchModifyAction,
  HyperCoreCancelAction,
  HyperCoreCancelByCloidAction,
  HyperCoreModifyAction,
  HyperCoreOrder,
  HyperCoreOrderAction,
  HyperCoreOrderType,
  HyperCoreTimeInForce,
  HyperCoreUpdateIsolatedMarginAction,
  HyperCoreUpdateLeverageAction,
}
