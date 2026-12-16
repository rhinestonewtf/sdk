import { privateKeyToAccount } from 'viem/accounts'
import { base } from 'viem/chains'
import { expect, onTestFinished, test, vi } from 'vitest'
import { createFakeRpc } from '../../test/fakes/rpc'
import { RhinestoneSDK } from '../index'
import { toSession } from '../smart-sessions'

async function deployedAccount(type: 'kernel' | 'nexus') {
  const rpc = await createFakeRpc({ chainId: base.id, code: '0x6000' })
  onTestFinished(rpc.close)
  const sdk = new RhinestoneSDK({
    auth: { mode: 'apiKey', apiKey: 'offline' },
    provider: { type: 'custom', urls: { [base.id]: rpc.url } },
  })
  const owner = privateKeyToAccount(`0x${'ab'.repeat(32)}`)
  const account = await sdk.createAccount({
    evm: { account: { type }, owners: { type: 'ecdsa', accounts: [owner] } },
  })
  return { account, owner }
}

test('Nexus presents the original typed data to the selected owner', async () => {
  const { account, owner } = await deployedAccount('nexus')
  const sign = vi.spyOn(owner, 'signTypedData')
  const typedData = {
    domain: { chainId: base.id, verifyingContract: account.getAddress('evm') },
    types: { Pay: [{ name: 'amount', type: 'uint256' }] },
    primaryType: 'Pay',
    message: { amount: 42n },
  } as const
  await account.signTypedData(typedData, base, {
    type: 'owner',
    kind: 'ecdsa',
    accounts: [owner],
  })
  expect(sign).toHaveBeenCalledExactlyOnceWith(typedData)
})

test('Kernel prompts only the selected signer and separates owner and session messages', async () => {
  const { account, owner } = await deployedAccount('kernel')
  const key = privateKeyToAccount(`0x${'cd'.repeat(32)}`)
  const ownerSign = vi.spyOn(owner, 'signMessage')
  const sessionSign = vi.spyOn(key, 'signMessage')
  const session = toSession({
    chain: base,
    owners: { type: 'ecdsa', accounts: [key] },
  })
  await account.signMessage('hello', base, undefined)
  expect(ownerSign).toHaveBeenCalledOnce()
  expect(sessionSign).not.toHaveBeenCalled()
  await account.signMessage('hello', base, { type: 'session', session })
  expect(ownerSign).toHaveBeenCalledOnce()
  expect(sessionSign).toHaveBeenCalledOnce()
  expect(sessionSign.mock.calls[0]).not.toEqual(ownerSign.mock.calls[0])
})
