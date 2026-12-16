import { hashMessage, recoverTypedDataAddress, slice } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { base } from 'viem/chains'
import { expect, test } from 'vitest'
import { toEvmChainReference } from '../chains/caip2'
import { createStaticAccountRuntime } from '../config/account-runtime'
import { resolveConfig } from '../config/resolve'
import { ecdsaSignerId } from '../modules/validators/signer-id'
import { getSmartSessionEmissaryAddress } from '../modules/validators/smart-sessions/module'
import { toSession } from '../modules/validators/smart-sessions/resolve'
import { signErc1271 } from './erc1271'
import { createSignerInvocationPort } from './signers/registry'

const owner = privateKeyToAccount(`0x${'ab'.repeat(32)}`)
const signerId = ecdsaSignerId(owner)
const owners = { type: 'ecdsa' as const, accounts: [owner] }
const dependencies = {
  signerInvoker: () =>
    createSignerInvocationPort({
      signers: { [signerId]: { kind: 'ecdsa', account: owner } },
    }),
  checkpoints: { read: async () => [] },
}

function runtime(type: 'nexus' | 'kernel') {
  const { account } = resolveConfig(
    { auth: { mode: 'apiKey', apiKey: 'offline' } },
    { account: { type }, owners },
  )
  return createStaticAccountRuntime(account, toEvmChainReference(base.id), true)
}

test('Nexus signs the original typed data with the selected owner', async () => {
  const nexus = runtime('nexus')
  const typedData = {
    domain: { chainId: base.id, verifyingContract: nexus.identity.address },
    types: { Pay: [{ name: 'amount', type: 'uint256' }] },
    primaryType: 'Pay',
    message: { amount: 42n },
  } as const
  const validator = nexus.construction.owner
  if (!validator) throw new Error('Missing owner')
  const { signature } = await signErc1271(
    dependencies,
    nexus,
    { typedData },
    {
      kind: 'owner',
      validator,
      signerIds: [signerId],
    },
  )
  expect(
    await recoverTypedDataAddress({
      ...typedData,
      signature: slice(signature, 20),
    }),
  ).toBe(owner.address)
})

test('Kernel distinguishes the root owner from a session signing the same message', async () => {
  const kernel = runtime('kernel')
  const content = { message: 'hello' }
  const session = toSession({ chain: base, owners })
  const root = await signErc1271(dependencies, kernel, content)
  const delegated = await signErc1271(dependencies, kernel, content, {
    kind: 'smart-session',
    session,
  })
  expect(slice(root.signature, 0, 1)).toBe('0x00')
  expect(slice(delegated.signature, 0, 1)).toBe('0x01')
  expect(slice(delegated.signature, 1, 21)).toBe(
    getSmartSessionEmissaryAddress('production').toLowerCase(),
  )
  expect(delegated.transcript.payloadId).toBe(hashMessage(content.message))
  expect(slice(delegated.signature, 53, 54)).toBe('0x00')
  expect(slice(delegated.signature, 54, 86)).toBe(session.permissionId)
  expect(slice(delegated.signature, -65)).not.toBe(slice(root.signature, -65))
})
