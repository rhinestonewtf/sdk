import type { EvmAccountConfig } from '../../src/evm/index'
import type { PerpMarket, PerpPosition } from '../../src/hypercore/index'
import { getPerpMarkets, getPerpPosition } from '../../src/hypercore/index'
import { RhinestoneSDK } from '../../src/index'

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

void configured
void sdk
void markets
void position
