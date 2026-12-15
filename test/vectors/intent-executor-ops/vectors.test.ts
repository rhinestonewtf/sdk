import {
  type Address,
  getAddress,
  type Hex,
  hashTypedData,
  hexToBytes,
} from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { describe, expect, test } from 'vitest'
import { toEvmChainReference } from '../../../src/chains/caip2'
import { getChainById } from '../../../src/chains/catalog'
import { createStaticAccountRuntime } from '../../../src/config/account-runtime'
import { resolveConfig } from '../../../src/config/resolve'
import {
  encodeIntentExecutorCall,
  getSingleChainOpsTypedData,
} from '../../../src/modules/intent-executor'
import { toSession } from '../../../src/modules/validators/smart-sessions/resolve'
import {
  createIntentId,
  intentExecutorLegCall,
  prepareIntentExecutorOperation,
} from '../../../src/transactions/intents/executor-operation'
import vectors from './vectors.json'

type Environment = keyof typeof vectors.environments
type Vector = (typeof vectors.environments)[Environment]['cases'][number]

const eoa = privateKeyToAccount(`0x${'00'.repeat(31)}01`)
const signature = vectors.signature as Hex
const nowMs = 1_800_000_000_000
const environments = Object.keys(vectors.environments) as Environment[]

const cases = environments.flatMap((environment) =>
  vectors.environments[environment].cases.map(
    (vector) => [`${environment} ${vector.name}`, environment, vector] as const,
  ),
)

function calls(vector: Vector) {
  return vector.calls.map(({ target, value, data }) => ({
    target: target as Address,
    value: BigInt(value),
    data: data as Hex,
  }))
}

function runtime(environment: Environment, chainId: number) {
  const { account } = resolveConfig(
    {
      auth: { mode: 'apiKey', apiKey: 'vectors' },
      useDevContracts: environment === 'development',
    },
    {
      account: { type: 'nexus' },
      owners: { type: 'ecdsa', accounts: [eoa] },
      eoa,
    },
  )
  return createStaticAccountRuntime(account, toEvmChainReference(chainId), true)
}

describe(`IntentExecutor operations match orchestrator v1 @ ${vectors.provenance.commit.slice(0, 9)}`, () => {
  test('the vector account is the EIP-7702 EOA of private key 0x…01', () => {
    expect(eoa.address.toLowerCase()).toBe(vectors.account)
  })

  test.each(environments)(
    '%s intentId equals v1 getRandomNonce(ID_DIGIT) over the same 30 random bytes',
    (environment) => {
      const { randomBytes, intentId } = vectors.environments[environment]
      expect(
        createIntentId(environment, () => hexToBytes(randomBytes as Hex)),
      ).toBe(BigInt(intentId))
    },
  )

  test.each(cases)(
    '%s: digest equals v1 getIntentExecutorOpsDigest, calldata equals v1 IntentExecutorAdapter.fillAdapterCall standalone',
    (_name, environment, vector) => {
      const operation = {
        chainId: vector.chainId,
        intentExecutor: getAddress(vector.intentExecutor),
        account: vectors.account as Address,
        nonce: BigInt(vectors.environments[environment].intentId),
        signatureMode: vector.signatureMode as 1 | 5,
        calls: calls(vector),
        ...(vector.expires === undefined
          ? {}
          : { expires: BigInt(vector.expires) }),
      }
      const typedData = getSingleChainOpsTypedData(operation)
      expect(typedData.primaryType).toBe(vector.primaryType)
      expect(hashTypedData(typedData)).toBe(vector.digest)
      expect(encodeIntentExecutorCall(operation, signature)).toBe(vector.data)
    },
  )

  test.each(cases)(
    '%s: prepareIntentExecutorOperation picks the same IntentExecutor, variant and signature mode as v1',
    async (_name, environment, vector) => {
      const { randomBytes, intentId } = vectors.environments[environment]
      const chain = toEvmChainReference(vector.chainId)
      const account = runtime(environment, vector.chainId)
      const unenabledSession = {
        kind: 'smart-session' as const,
        byChain: {
          [vector.chainId]: {
            session: toSession({
              chain: getChainById(vector.chainId),
              owners: { type: 'ecdsa', accounts: [eoa] },
            }),
            enableData: {
              userSignature: `0x${'22'.repeat(65)}` as Hex,
              hashesAndChainIds: [],
              sessionToEnableIndex: 0,
            },
          },
        },
      }
      const prepared = await prepareIntentExecutorOperation(
        {
          account: { forChain: async () => account },
          signerInvoker: { invoke: async () => ({}) as never },
          checkpoints: {
            read: async (checkpoint) => [
              { kind: 'session-enabled', id: checkpoint.id, enabled: false },
            ],
          },
          clock: { now: () => nowMs },
          randomBytes: () => hexToBytes(randomBytes as Hex),
        },
        {
          chain,
          calls: calls(vector),
          ...(vector.expires === undefined ? {} : { expires: vector.expires }),
          ...(vector.signatureMode === 5 ? { signers: unenabledSession } : {}),
        },
      )
      expect(prepared.intentId).toBe(BigInt(intentId))
      expect(prepared.operation.account).toBe(eoa.address)
      expect(prepared.typedData.primaryType).toBe(vector.primaryType)
      expect(hashTypedData(prepared.typedData)).toBe(vector.digest)
      expect(intentExecutorLegCall(prepared, signature)).toEqual({
        to: getAddress(vector.to),
        data: vector.data,
      })
    },
  )
})
