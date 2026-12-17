import type {
  RhinestoneAccountConfig,
  RhinestoneSDKConfig,
} from '../config/account'
import type { RhinestoneAccount } from './account'
import { attachAccount, composeSdk, type SdkComposition } from './accounts'

/**
 * Create accounts that share authentication, provider, bundler and paymaster settings.
 */
class RhinestoneSDK {
  readonly #sdk: SdkComposition

  /**
   * Create an authenticated Rhinestone SDK instance.
   *
   * `apiKey` is your integrator's API key, loaded securely from your environment.
   * @param options Shared configuration applied to every account created by this instance
   * @example
   * ```ts
   * import { RhinestoneSDK } from '@rhinestone/sdk'
   *
   * const sdk = new RhinestoneSDK({
   *   auth: { mode: 'apiKey', apiKey },
   * })
   * ```
   */
  constructor(options: RhinestoneSDKConfig) {
    this.#sdk = composeSdk(options)
  }

  /**
   * Create an account using this instance's shared configuration.
   *
   * `owner` is a configured viem signing account; `apiKey` is your integrator's
   * API key. Account creation derives a handle; it does not deploy it onchain.
   * @param config Per-account configuration (owners, account type, modules, sessions)
   * @returns The account instance
   * @example
   * ```ts
   * import { RhinestoneSDK } from '@rhinestone/sdk'
   *
   * const sdk = new RhinestoneSDK({
   *   auth: { mode: 'apiKey', apiKey },
   * })
   *
   * const account = await sdk.createAccount({
   *   evm: { owners: { type: 'ecdsa', accounts: [owner] } },
   * })
   * ```
   */
  async createAccount<const C extends RhinestoneAccountConfig>(
    config: C,
  ): Promise<RhinestoneAccount<C>> {
    return attachAccount(this.#sdk, config)
  }
}

export { RhinestoneSDK }
