import type {
  AccountProviderConfig as CurrentAccountProviderConfig,
  CallInput as CurrentCallInput,
  SessionDefinition as CurrentSessionDefinition,
} from '@rhinestone/sdk'
import type { EvmAccountConfig as CurrentEvmAccountConfig } from '@rhinestone/sdk/evm'
import type {
  AccountProviderConfig as ReleaseAccountProviderConfig,
  CallInput as ReleaseCallInput,
  SessionDefinition as ReleaseSessionDefinition,
} from '@rhinestone/sdk-base'
import type { EvmAccountConfig as ReleaseEvmAccountConfig } from '@rhinestone/sdk-base/evm'

type Assignable<To, From extends To> = From

// Solana unique-symbol brands have distinct identities in the two installations.
type ReleaseToCurrent = [
  Assignable<CurrentAccountProviderConfig, ReleaseAccountProviderConfig>,
  Assignable<CurrentCallInput, ReleaseCallInput>,
  Assignable<CurrentEvmAccountConfig, ReleaseEvmAccountConfig>,
  Assignable<CurrentSessionDefinition, ReleaseSessionDefinition>,
]

type CurrentToRelease = [
  Assignable<ReleaseAccountProviderConfig, CurrentAccountProviderConfig>,
  Assignable<ReleaseCallInput, CurrentCallInput>,
  Assignable<ReleaseEvmAccountConfig, CurrentEvmAccountConfig>,
  Assignable<ReleaseSessionDefinition, CurrentSessionDefinition>,
]

declare const releaseToCurrent: ReleaseToCurrent
declare const currentToRelease: CurrentToRelease
void releaseToCurrent
void currentToRelease
