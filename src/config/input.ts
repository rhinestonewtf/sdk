import type { Account, Address } from 'viem'
import type { AccountInitData, AccountInput } from '../accounts/types'
import type { ModuleInput } from '../modules/types'
import type { ValidatorInput } from '../modules/validators/types'

export type SdkAuthInput = { mode: 'apiKey'; apiKey: string }

export type ProviderInput = {
  type: 'custom'
  urls: Record<number, string>
}

interface SdkConstructionInputBase {
  provider?: ProviderInput
  endpointUrl?: string
  useDevContracts?: boolean
  headers?: Record<string, string>
}

export type SdkConstructionInput = SdkConstructionInputBase & {
  auth: SdkAuthInput
}

export interface RecoveryInput {
  guardians: Account[]
  threshold?: number
}

export interface AccountConstructionInput {
  account?: AccountInput
  owners?: ValidatorInput
  sessions?: {
    enabled: boolean
    module?: Address
    compatibilityFallback?: Address
  }
  recovery?: RecoveryInput
  eoa?: Account
  modules?: ModuleInput[]
  initData?: AccountInitData
}
