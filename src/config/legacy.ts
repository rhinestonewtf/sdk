import type { AccountConstructionInput, SdkConstructionInput } from './input'
import { assertNoRemovedApiKey, assertSdkAuthInput } from './removed-inputs'

export interface LegacySdkConfigSnapshot<AuthProvider> {
  readonly authProvider: AuthProvider
  readonly endpointUrl: SdkConstructionInput['endpointUrl']
  readonly provider: SdkConstructionInput['provider']
  readonly useDevContracts: SdkConstructionInput['useDevContracts']
  readonly headers: SdkConstructionInput['headers']
}

export type LegacyAccountConfig<AuthProvider> = AccountConstructionInput & {
  _authProvider?: AuthProvider
  endpointUrl?: SdkConstructionInput['endpointUrl']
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
    endpointUrl: input.endpointUrl,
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
    endpointUrl: sdk.endpointUrl,
    provider: sdk.provider,
    useDevContracts: sdk.useDevContracts,
    headers: sdk.headers,
  }
}
