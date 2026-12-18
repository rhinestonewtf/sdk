import { type Address, isAddress } from 'viem'
import type { RhinestoneAccountConfig } from '../config/account'
import type {
  AccountConstructionInput,
  SdkConstructionInput,
} from '../config/input'
import {
  captureLegacySdkConfig,
  createLegacyAccountConfig,
  type LegacyAccountConfig,
  type LegacySdkConfigSnapshot,
} from '../config/legacy'
import {
  materializeAccountInvocationContext,
  resolveSdkConfig,
} from '../config/resolve'
import { resolveSolanaAccount } from '../config/solana'
import {
  assertAccountOwnersConfigured,
  exactKeys,
  record,
} from '../config/validate'
import {
  AccountVmNotConfiguredError,
  InvalidAccountConfigError,
} from '../errors/capability'
import { createSolanaAccountExecution } from '../execution/solana-account'
import {
  createAccountFacade,
  getEvmAddress,
  type RhinestoneAccount,
  type RhinestoneAccountBase,
} from './account'
import {
  createConfiguredCoreComposition,
  createSwigDependencies,
} from './compose'
import type { CoreComposition } from './compose-types'
import { executionMethods, swigSigner } from './solana'

export interface SdkComposition {
  readonly composition: CoreComposition<LegacyAccountConfig<unknown>>
  readonly snapshot: LegacySdkConfigSnapshot<unknown>
}

export function composeSdk(input: SdkConstructionInput): SdkComposition {
  const resolved = resolveSdkConfig(input)
  return {
    composition:
      createConfiguredCoreComposition<LegacyAccountConfig<unknown>>(resolved),
    snapshot: captureLegacySdkConfig(input, resolved.auth),
  }
}

const EVM_KEYS = [
  'account',
  'owners',
  'sessions',
  'recovery',
  'eoa',
  'modules',
  'initData',
]

export function attachAccount<const C extends RhinestoneAccountConfig>(
  sdk: SdkComposition,
  config: C,
): RhinestoneAccount<C> {
  const input = record(config, 'account configuration')
  exactKeys(input, ['evm', 'solana'], 'account')
  if (
    (!Object.hasOwn(input, 'evm') && !Object.hasOwn(input, 'solana')) ||
    (input.evm === undefined && input.solana === undefined)
  ) {
    throw new InvalidAccountConfigError('at least one VM must be configured')
  }

  const { composition, snapshot } = sdk
  let evmReceiver: Address | undefined
  let managedEvm: LegacyAccountConfig<unknown> | undefined
  if (input.evm !== undefined) {
    const evm = record(input.evm, 'EVM configuration')
    if (Object.hasOwn(evm, 'address')) {
      exactKeys(evm, ['address'], 'EVM receiver')
      if (typeof evm.address !== 'string' || !isAddress(evm.address)) {
        throw new InvalidAccountConfigError('EVM receiver address is invalid')
      }
      evmReceiver = evm.address
    } else {
      exactKeys(evm, EVM_KEYS, 'managed EVM')
      managedEvm = createLegacyAccountConfig(
        evm as AccountConstructionInput,
        snapshot,
      )
      assertAccountOwnersConfigured(
        materializeAccountInvocationContext(
          composition.config,
          managedEvm,
          'get-address',
        ).account,
      )
    }
  }

  const solana =
    input.solana === undefined
      ? undefined
      : resolveSolanaAccount(input.solana, () => {
          if (!managedEvm) return evmReceiver ? [evmReceiver] : []
          return [
            getEvmAddress(composition, managedEvm),
            getEvmAddress(composition, {
              ...managedEvm,
              useDevContracts: !managedEvm.useDevContracts,
            }),
          ]
        })
  const captured = Object.freeze({
    ...config,
    ...(evmReceiver ? { evm: Object.freeze({ address: evmReceiver }) } : {}),
    ...(managedEvm ? { evm: managedEvm } : {}),
    ...(solana ? { solana: solana.config } : {}),
  }) as RhinestoneAccountBase<C>['config']
  const solanaExecution =
    solana?.managed &&
    createSolanaAccountExecution({
      swig: solana.managed.swig,
      wallet: solana.address,
      signer: swigSigner(solana.managed.owner),
      ...createSwigDependencies(composition.config),
    })
  if (managedEvm) {
    const account = createAccountFacade<C>(
      managedEvm,
      captured,
      composition,
      solana?.address,
    )
    return {
      ...account,
      ...executionMethods(solanaExecution, account),
    } as RhinestoneAccount<C>
  }

  const account: RhinestoneAccountBase<C> = {
    config: captured,
    getAddress(vm) {
      if (vm === 'evm' && evmReceiver) return evmReceiver as never
      if (vm === 'solana' && solana) return solana.address as never
      throw new AccountVmNotConfiguredError(String(vm))
    },
    ...(solanaExecution ? executionMethods(solanaExecution) : {}),
  }
  return Object.freeze(account) as RhinestoneAccount<C>
}
