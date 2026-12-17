import type { Address, HashTypedDataParameters, Hex } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { mainnet } from 'viem/chains'
import * as ecdsaActions from '../../src/actions/ecdsa'
import * as actions from '../../src/actions/index'
import * as mfaActions from '../../src/actions/mfa'
import * as passkeyActions from '../../src/actions/passkeys'
import * as sessionActions from '../../src/actions/smart-sessions'
import type { SponsorLimitKey } from '../../src/errors/index'
import * as errors from '../../src/errors/index'
import * as evm from '../../src/evm/index'
import {
  type EvmAccountConfig,
  MULTI_FACTOR_VALIDATOR_V2_ADDRESS,
} from '../../src/evm/index'
import type * as root from '../../src/index'
import {
  type RhinestoneAccount,
  type RhinestoneAccountConfig,
  RhinestoneSDK,
  type SessionSigning,
  type SessionSigningContent,
  type SignerSet,
  type UserOperationResult,
} from '../../src/index'
import * as jwtServer from '../../src/jwt-server/index'
import * as passkeySigning from '../../src/signing/passkeys'
import * as smartSessions from '../../src/smart-sessions/index'
import * as solanaEntry from '../../src/solana/index'
import { solanaAddress } from '../../src/solana/index'

const owner = privateKeyToAccount(`0x${'11'.repeat(32)}`)
const recipient = '0x0000000000000000000000000000000000000001'
const accountConfig = {
  account: { type: 'safe', version: '1.4.1', adapter: '2.0.0' },
  owners: { type: 'ecdsa', accounts: [owner], threshold: 1 },
} satisfies EvmAccountConfig

const registryFreeMfaConfig = {
  owners: {
    type: 'multi-factor',
    module: MULTI_FACTOR_VALIDATOR_V2_ADDRESS,
    validators: [{ type: 'ecdsa', accounts: [owner] }],
  },
} satisfies EvmAccountConfig

new RhinestoneSDK({
  auth: { mode: 'apiKey' as const, apiKey: 'legacy-api-key' },
})
new RhinestoneSDK({
  auth: { mode: 'apiKey', apiKey: 'api-key' },
  provider: { type: 'custom', urls: { [mainnet.id]: 'https://rpc.example' } },
  bundler: { type: 'custom', url: 'https://bundler.example' },
  paymaster: {
    type: 'custom',
    url: { [mainnet.id]: 'https://paymaster.example' },
  },
  headers: { 'x-sdk-consumer': 'type-test' },
})
new RhinestoneSDK({
  auth: {
    mode: 'experimental_jwt',
    accessToken: async () => 'access-token',
  },
})

declare const account: RhinestoneAccount
declare const typedData: HashTypedDataParameters
const signingContent: SessionSigningContent = {
  domain: { name: 'Example', chainId: mainnet.id },
  types: { Example: [{ name: 'value', type: 'uint256' }] },
  primaryType: 'Example',
}
const sessionSigning: SessionSigning = {
  mode: 'scoped',
  allowedContents: [signingContent],
}
void sessionSigning

const ownerSigners = {
  type: 'owner',
  kind: 'ecdsa',
  accounts: [owner],
} as const satisfies SignerSet

const sponsorLimitKey: SponsorLimitKey = 'perIntentUSD'
const messageSignature: Promise<Hex> = account.signMessage(
  'message',
  mainnet,
  ownerSigners,
)
const typedDataSignature: Promise<Hex> = account.signTypedData(
  typedData,
  mainnet,
  ownerSigners,
)
const userOperation: Promise<UserOperationResult> = account.sendUserOperation({
  chain: mainnet,
  calls: [{ to: recipient }],
  signers: ownerSigners,
})

void messageSignature
void typedDataSignature
void userOperation
void registryFreeMfaConfig
void sponsorLimitKey
void actions
void ecdsaActions
void mfaActions
void passkeyActions
void sessionActions
void errors
void jwtServer
void passkeySigning
void smartSessions
void evm

// VM-specific surface lives only in `/solana` and `/evm`.
void solanaEntry.createSolanaSwigId
void solanaEntry.solanaDevnet
void evm.OWNABLE_VALIDATOR_ADDRESS
void evm.WEBAUTHN_VALIDATOR_ADDRESS
void evm.MULTI_FACTOR_VALIDATOR_ADDRESS
void evm.SMART_SESSION_EMISSARY_ADDRESS
void evm.experimental_getRhinestoneInitData
type MovedTypes = [
  solanaEntry.SolanaAddress,
  solanaEntry.SolanaChain,
  solanaEntry.SolanaStandaloneAccount,
  solanaEntry.SolanaAccountConfig,
  evm.EvmAccountEntry,
  evm.EvmReceiverAccountConfig,
  evm.ManagedEvmAccount,
]
type RootValue = keyof typeof root
const rootWithoutSolanaAddress: RootValue = 'RhinestoneSDK'
// @ts-expect-error Solana helpers are not exported from the root
const rootSolanaAddress: RootValue = 'solanaAddress'
// @ts-expect-error Solana chains are not exported from the root
const rootSolanaMainnet: RootValue = 'solanaMainnet'
// @ts-expect-error Swig id helper is not exported from the root
const rootSwigId: RootValue = 'createSolanaSwigId'
// @ts-expect-error validator constants are not exported from the root
const rootOwnable: RootValue = 'OWNABLE_VALIDATOR_ADDRESS'
// @ts-expect-error Solana types are not exported from the root
type RootSolanaAddress = root.SolanaAddress
// @ts-expect-error EVM account types are not exported from the root
type RootEvmAccountConfig = root.EvmAccountConfig
void rootWithoutSolanaAddress
void rootSolanaAddress
void rootSolanaMainnet
void rootSwigId
void rootOwnable
export type { MovedTypes, RootEvmAccountConfig, RootSolanaAddress }

async function crossVmAccountSurface() {
  const sdk = new RhinestoneSDK({
    auth: { mode: 'apiKey' as const, apiKey: 'types' },
  })
  const solana = solanaAddress('11111111111111111111111111111111')
  const managed = await sdk.createAccount({
    evm: accountConfig,
    solana: { address: solana },
  })
  const evmAddress: Address = managed.getAddress('evm')
  const nativeSolana: typeof solana = managed.getAddress('solana')
  const receiver = await sdk.createAccount({ solana: { address: solana } })
  receiver.getAddress('solana')
  // @ts-expect-error EVM is not configured
  receiver.getAddress('evm')
  // @ts-expect-error VM selection is required
  managed.getAddress()
  // @ts-expect-error legacy flat account configuration was removed
  sdk.createAccount(accountConfig)
  // @ts-expect-error at least one VM is required
  sdk.createAccount({})

  declareWidenedConfig(sdk)
  void evmAddress
  void nativeSolana
}
void crossVmAccountSurface

async function declareWidenedConfig(sdk: RhinestoneSDK) {
  const config = null as unknown as RhinestoneAccountConfig
  const widened = await sdk.createAccount(config)
  const maybeEvm: Address | undefined = widened.getAddress('evm')
  // @ts-expect-error a widened config does not prove a managed EVM account
  widened.prepareExecution({ chain: mainnet, calls: [{ to: recipient }] })
  void maybeEvm
}
void declareWidenedConfig
