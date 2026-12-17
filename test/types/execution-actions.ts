import { baseSepolia as chain } from 'viem/chains'
import { expectTypeOf } from 'vitest'
import * as passkeys from '../../src/actions/passkeys'
import type { RhinestoneAccount } from '../../src/index'

declare const account: RhinestoneAccount
declare const credential: Parameters<typeof passkeys.enable>[0]

account.prepareExecution({ chain, calls: [passkeys.enable(credential)] })
account.prepareExecution({
  chain,
  calls: [{ to: account.getAddress('evm') }, passkeys.disable()],
})

type Calls = Parameters<typeof account.prepareExecution>[0]['calls']
expectTypeOf<readonly []>().not.toMatchTypeOf<Calls>()
expectTypeOf<[{ data: '0x' }]>().not.toMatchTypeOf<Calls>()
expectTypeOf<[{ resolve: () => Promise<string> }]>().not.toMatchTypeOf<Calls>()
