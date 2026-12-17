import { type CallInput, RhinestoneSDK } from '@rhinestone/sdk'
import {
  InvalidSolanaTransactionArtifactError,
  isIntentIdConflictError,
  isIntentRejectedError,
  isIntentSubmissionFailedError,
  isInvalidSolanaTransactionArtifactError,
  isRetryable,
} from '@rhinestone/sdk/errors'
import type { EvmAccountConfig } from '@rhinestone/sdk/evm'
import * as evmExports from '@rhinestone/sdk/evm'
import { toSession, validateSession } from '@rhinestone/sdk/smart-sessions'
// @ts-expect-error The passkey-only permission alias was removed.
import type { SolanaPasskeyPermission } from '@rhinestone/sdk/solana'
import * as solanaExports from '@rhinestone/sdk/solana'
import { createSolanaSwigId, solanaAddress } from '@rhinestone/sdk/solana'
import { privateKeyToAccount } from 'viem/accounts'
import { base } from 'viem/chains'

// @ts-expect-error The removed SDK shorthand must fail against packed declarations.
new RhinestoneSDK({ apiKey: 'removed' })
new RhinestoneSDK({
  auth: { mode: 'apiKey', apiKey: 'contract' },
  // @ts-expect-error Present undefined shorthand cannot accompany nested auth.
  apiKey: undefined,
})
const definitionOwners = {
  type: 'ecdsa' as const,
  accounts: [privateKeyToAccount(`0x${'11'.repeat(32)}`)],
}
// @ts-expect-error Raw claims are not new session definitions.
toSession({ chain: base, owners: definitionOwners, claimPolicies: [] })
validateSession({
  chain: base,
  owners: definitionOwners,
  // @ts-expect-error Undefined raw claims are not accepted either.
  claimPolicies: undefined,
})
const compiledSession = toSession({ chain: base, owners: definitionOwners })
void compiledSession.claimPolicies
void (null as unknown as SolanaPasskeyPermission)

const owner = privateKeyToAccount(
  '0x0000000000000000000000000000000000000000000000000000000000000001',
)
const evm = {
  owners: { type: 'ecdsa', accounts: [owner] },
} satisfies EvmAccountConfig
const solana = solanaAddress('11111111111111111111111111111111')
// Existing dev-v1 Swig state account for `owner`; its wallet PDA is derived.
const managedSolanaSwig = solanaAddress(
  '2ej2RiZCart1JjMrjWxNmwMXDrHUZZ6HtwDHJ4CuC8aD',
)
const sdk = new RhinestoneSDK({
  auth: { mode: 'apiKey' as const, apiKey: 'contract' },
})

async function useCurrentAccountApi() {
  const account = await sdk.createAccount({ evm, solana: { address: solana } })
  const calls = [{ to: owner.address }] satisfies [CallInput]
  const prepared = await account.prepareExecution({ chain: base, calls })
  const signed = await account.signExecution(prepared)
  const submitted = await account.submitExecution(signed)
  await account.waitForExecution(submitted)
  account.getAddress('evm')
  account.getAddress('solana')

  const receiver = await sdk.createAccount({ solana: { address: solana } })
  receiver.getAddress('solana')
  // @ts-expect-error receiver-only handles cannot transact
  receiver.prepareExecution({})
  // @ts-expect-error the legacy flat constructor is intentionally removed
  sdk.createAccount(evm)
  // @ts-expect-error VM selection is required
  account.getAddress()
}

async function useManagedSolanaApi() {
  const devSdk = new RhinestoneSDK({
    auth: { mode: 'apiKey' as const, apiKey: 'contract' },
    useDevContracts: true,
  })
  const account = await devSdk.createAccount({
    evm,
    solana: {
      owner: { type: 'ecdsa', account: owner },
      swig: managedSolanaSwig,
    },
  })
  account.getAddress('solana')
  const independent = createSolanaSwigId()
  const standalone = await devSdk.createAccount({
    solana: {
      owner: { type: 'ecdsa', account: owner },
      swig: independent.swig,
    },
  })
  standalone.getAddress('solana')
}

const invalidArtifact = new InvalidSolanaTransactionArtifactError('fixture')
declare const failure: unknown
const recognizedErrors: boolean[] = [
  isInvalidSolanaTransactionArtifactError(invalidArtifact),
  isIntentIdConflictError(failure),
  isIntentSubmissionFailedError(failure),
  isRetryable(failure),
]
const refusalReason: string | undefined = isIntentRejectedError(failure)
  ? failure.reason
  : undefined

void useCurrentAccountApi
void useManagedSolanaApi
void recognizedErrors
void refusalReason
void evmExports.experimental_getRhinestoneInitData
void evmExports.OWNABLE_VALIDATOR_ADDRESS
void solanaExports.solanaAddress
