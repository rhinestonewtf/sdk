import type { AccountConstructionInput, SdkConstructionInput } from './input'
import { assertNoRemovedApiKey, assertSdkAuthInput } from './removed-inputs'

export interface LegacySdkConfigSnapshot<AuthProvider> {
  readonly authProvider: AuthProvider
  readonly provider: SdkConstructionInput['provider']
  readonly useDevContracts: SdkConstructionInput['useDevContracts']
  readonly headers: SdkConstructionInput['headers']
}

export type LegacyAccountConfig<AuthProvider> = AccountConstructionInput & {
  _authProvider?: AuthProvider
  provider?: SdkConstructionInput['provider']
  useDevContracts?: SdkConstructionInput['useDevContracts']
  headers?: SdkConstructionInput['headers']
}

export function captureLegacySdkConfig<AuthProvider>(
  input: SdkConstructionInput,
  authProvider: AuthProvider,
): LegacySdkConfigSnapshot<AuthProvider> {
  assertSdkAuthInput(input)
  return {
    authProvider,
    provider: input.provider,
    useDevContracts: input.useDevContracts,
    headers: input.headers,
  }
}

export function createLegacyAccountConfig<AuthProvider>(
  input: AccountConstructionInput,
  sdk: LegacySdkConfigSnapshot<AuthProvider>,
): LegacyAccountConfig<AuthProvider> {
  assertNoRemovedApiKey(input)
  return {
    ...input,
    _authProvider: sdk.authProvider,
    provider: sdk.provider,
    useDevContracts: sdk.useDevContracts,
    headers: sdk.headers,
  }
}
