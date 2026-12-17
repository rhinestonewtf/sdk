import type { WireQuoteRequest } from '../../src/clients/orchestrator/wire'
import type { EvmAccountConfig } from '../../src/evm/index'
import type { PerpMarket, PerpPosition } from '../../src/hypercore/index'
import { getPerpMarkets, getPerpPosition } from '../../src/hypercore/index'
import type { HyperCoreAction } from '../../src/index'
import { RhinestoneSDK } from '../../src/index'

type AssignableTo<Narrow, Wide> = [Narrow] extends [Wide] ? true : never

type WireHyperCoreDestination = Extract<
  WireQuoteRequest['destination'],
  { vm: 'hypercore' }
>
type WireHyperCoreAction = NonNullable<
  NonNullable<WireHyperCoreDestination['execution']>['actions']
>[number]

// `HyperCoreAction` is hand-written for its documentation and its `Hex`/`Address`
// field types, so nothing makes it track the generated wire shape except this.
// It catches the drift that matters — a field the orchestrator now requires, or
// an enum it has narrowed — because either makes ours stop assigning. It does
// not catch the wire growing a value we simply do not offer yet.
const actionMatchesWire: AssignableTo<HyperCoreAction, WireHyperCoreAction> =
  true

const account = '0x1111111111111111111111111111111111111111' as const

// Where the reads reach Hyperliquid is SDK config, not a per-call argument.
const configured: EvmAccountConfig & { hyperliquid?: unknown } = {
  account: { type: 'nexus', version: '1.2.0' },
  owners: { type: 'ecdsa', accounts: [] },
}
const sdk = new RhinestoneSDK({
  auth: { mode: 'apiKey' as const, apiKey: 'test' },
  hyperliquid: { apiUrl: 'https://api.hyperliquid-testnet.xyz' },
})

// The reads stay reachable for what they are actually for.
const markets: Promise<PerpMarket[]> = getPerpMarkets()
const position: Promise<PerpPosition | null> = getPerpPosition(account, 'BTC')

void actionMatchesWire
void configured
void sdk
void markets
void position
