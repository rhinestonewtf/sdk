import {
  type Address,
  bytesToHex,
  getAddress,
  type Hex,
  hashTypedData,
  hexToBigInt,
  keccak256,
  stringToHex,
  type TypedDataDefinition,
} from 'viem'
import type { AccountRuntime, AccountRuntimePort } from '../../accounts/adapter'
import type { Call } from '../../calls/types'
import type { EvmChainReference } from '../../chains/types'
import { UnsupportedAccountCapabilityError } from '../../errors/capability'
import {
  CallValueNotSupportedError,
  InvalidOperationExpiryError,
} from '../../errors/execution'
import {
  encodeIntentExecutorCall,
  getIntentExecutorModule,
  getSingleChainOpsTypedData,
  type IntentExecutorOperation,
  type IntentExecutorSignatureMode,
  supportsSignedExpiry,
} from '../../modules/intent-executor'
import type { ResolvedSessionSignerSet } from '../../modules/validators/smart-sessions/types'
import type { IntentSigningInput } from '../../signing/intent-plans/types'
import type {
  SignerInvocationPort,
  SigningCheckpointPort,
  SigningTranscript,
} from '../../signing/types'
import { intentSigningTopology } from './prepare'
import { prepareIntentSessions } from './sessions'
import { signIntentAuthorizations } from './sign-transaction'
import type { IntentInput } from './types'

type Environment = 'production' | 'development'

const INTENT_ID_DIGIT: Readonly<Record<Environment, number>> = {
  production: 4,
  development: 5,
}

const DEFAULT_EXPIRY_SECONDS = 120

const ARTIFACT_ID = 'operation'

export interface IntentExecutorOperationContext {
  readonly account: AccountRuntimePort
  readonly signerInvoker: SignerInvocationPort
  readonly checkpoints: SigningCheckpointPort
  readonly clock: { readonly now: () => number }
  readonly randomBytes?: (size: number) => Uint8Array
}

export interface IntentExecutorOperationInput {
  readonly chain: EvmChainReference
  readonly calls: readonly Call[]
  readonly expires?: number
  readonly signers?: IntentInput['signers']
}

export interface PreparedIntentExecutorOperation {
  readonly intentId: bigint
  readonly chain: EvmChainReference
  readonly operation: IntentExecutorOperation
  readonly typedData: TypedDataDefinition
  readonly signers?: IntentInput['signers']
  readonly signing: IntentSigningInput
  readonly resolvedSessions?: Readonly<Record<number, ResolvedSessionSignerSet>>
  readonly sessionEnvironment?: Environment
}

export interface IntentExecutorLegCall {
  readonly to: Address
  readonly data: Hex
}

export interface SignedIntentExecutorOperation {
  readonly account: Address
  readonly intentId: bigint
  readonly expires?: bigint
  readonly call: IntentExecutorLegCall
  readonly signature: Hex
  readonly prepared: PreparedIntentExecutorOperation
  readonly transcript: SigningTranscript
}

export async function prepareIntentExecutorOperation(
  context: IntentExecutorOperationContext,
  input: IntentExecutorOperationInput,
): Promise<PreparedIntentExecutorOperation> {
  const calls = operationCalls(input)
  const runtime = await context.account.forChain(input.chain)
  if (
    runtime.identity.definition.kind === 'eoa' ||
    (runtime.construction.eoa && !runtime.construction.deployed)
  ) {
    throw new UnsupportedAccountCapabilityError(
      'IntentExecutor needs a smart account or an EOA with an existing EIP-7702 delegation on this chain.',
      { capability: 'intentExecutorOperation', chainId: input.chain.id },
    )
  }
  const environment = runtime.construction.sessions.environment
  const expires = operationExpiry(input, environment, context.clock.now())
  const sessions = await resolveOperationSessions(context, input, runtime)
  const intentId = createIntentId(environment, context.randomBytes)
  const operation: IntentExecutorOperation = {
    chainId: input.chain.id,
    intentExecutor: getAddress(getIntentExecutorModule(environment).address),
    account: runtime.identity.address,
    nonce: intentId,
    signatureMode: sessions?.signatureMode ?? 1,
    calls,
    ...(expires === undefined ? {} : { expires }),
  }
  const typedData = getSingleChainOpsTypedData(operation)
  return {
    intentId,
    chain: input.chain,
    operation,
    typedData,
    ...(input.signers ? { signers: input.signers } : {}),
    signing: operationSigningInput({
      runtime,
      input,
      intentId,
      typedData,
      sessions: sessions?.byChain,
    }),
    ...(sessions
      ? { resolvedSessions: sessions.byChain, sessionEnvironment: environment }
      : {}),
  }
}

export async function signIntentExecutorOperation(
  context: Pick<
    IntentExecutorOperationContext,
    'account' | 'signerInvoker' | 'checkpoints'
  >,
  prepared: PreparedIntentExecutorOperation,
): Promise<SignedIntentExecutorOperation> {
  const { outputs, transcript } = await signIntentAuthorizations(context, {
    chain: prepared.chain,
    signing: prepared.signing,
    resolvedSessions: prepared.resolvedSessions,
    sessionEnvironment: prepared.sessionEnvironment,
    signers: prepared.signers,
  })
  const signature = outputs[ARTIFACT_ID]
  if (typeof signature !== 'string') {
    throw new Error('IntentExecutor operation signature is missing')
  }
  const { account, expires } = prepared.operation
  return {
    account,
    intentId: prepared.intentId,
    ...(expires === undefined ? {} : { expires }),
    call: intentExecutorLegCall(prepared, signature),
    signature,
    prepared,
    transcript,
  }
}

export function intentExecutorLegCall(
  prepared: Pick<PreparedIntentExecutorOperation, 'operation'>,
  signature: Hex,
): IntentExecutorLegCall {
  return {
    to: prepared.operation.intentExecutor,
    data: encodeIntentExecutorCall(prepared.operation, signature),
  }
}

export function createIntentId(
  environment: Environment,
  randomBytes: (size: number) => Uint8Array = (size) =>
    crypto.getRandomValues(new Uint8Array(size)),
): bigint {
  const bytes = randomBytes(30)
  if (bytes.length !== 30) {
    throw new Error(`Expected 30 random bytes, received ${bytes.length}`)
  }
  const digits = hexToBigInt(bytesToHex(bytes)).toString()
  return BigInt(`${INTENT_ID_DIGIT[environment]}${digits.slice(1)}`)
}

function operationCalls(input: IntentExecutorOperationInput): readonly Call[] {
  if (input.calls.length === 0) {
    throw new Error(
      `An IntentExecutor operation on chain ${input.chain.id} needs at least one call`,
    )
  }
  return input.calls.map((call, callIndex) => {
    const { value } = call
    if (value !== 0n) {
      throw new CallValueNotSupportedError({
        chainId: input.chain.id,
        callIndex,
        value,
      })
    }
    return { ...call }
  })
}

function operationExpiry(
  input: IntentExecutorOperationInput,
  environment: Environment,
  nowMs: number,
): bigint | undefined {
  const now = Math.floor(nowMs / 1000)
  const supported = supportsSignedExpiry(environment, input.chain.id)
  if (input.expires === undefined) {
    return supported ? BigInt(now + DEFAULT_EXPIRY_SECONDS) : undefined
  }
  if (
    !supported ||
    !Number.isSafeInteger(input.expires) ||
    input.expires <= now
  ) {
    throw new InvalidOperationExpiryError({
      chainId: input.chain.id,
      expires: input.expires,
      now,
      reason: supported ? 'invalid' : 'unsupported-chain',
    })
  }
  return BigInt(input.expires)
}

async function resolveOperationSessions(
  context: Pick<IntentExecutorOperationContext, 'checkpoints'>,
  input: IntentExecutorOperationInput,
  runtime: AccountRuntime,
): Promise<
  | {
      readonly signatureMode: IntentExecutorSignatureMode
      readonly byChain: Readonly<Record<number, ResolvedSessionSignerSet>>
    }
  | undefined
> {
  if (input.signers?.kind !== 'smart-session') return undefined
  if (input.signers.byChain[input.chain.id]?.session.oneTimeUse) {
    throw new Error(
      `The session for chain ${input.chain.id} is one-time-use, which an IntentExecutor operation cannot burn. Use a reusable grant.`,
    )
  }
  const sessions = await prepareIntentSessions({
    intent: { destination: input.chain, calls: [], signers: input.signers },
    runtime,
    requiredChains: [input.chain],
    authorizationOnly: true,
    context,
  })
  if (!sessions) return undefined
  return {
    signatureMode: sessions.signatureMode === 5 ? 5 : 1,
    byChain: sessions.byChain,
  }
}

function operationSigningInput(input: {
  readonly runtime: AccountRuntime
  readonly input: IntentExecutorOperationInput
  readonly intentId: bigint
  readonly typedData: TypedDataDefinition
  readonly sessions?: Readonly<Record<number, ResolvedSessionSignerSet>>
}): IntentSigningInput {
  const owner =
    input.input.signers?.kind === 'owner' ? input.input.signers : undefined
  const payload = {
    id: hashTypedData(input.typedData),
    chain: input.input.chain,
    typedData: input.typedData,
    usage: 'intent-destination' as const,
  }
  const independent = !input.sessions
  return {
    id: keccak256(stringToHex(input.intentId.toString())),
    preparedSignatureMode: input.sessions
      ? Object.values(input.sessions).some(
          ({ verifyExecutions }) => verifyExecutions,
        )
        ? 'session-with-execution-verification'
        : 'session'
      : 'default',
    ...intentSigningTopology(
      input.runtime,
      input.sessions,
      owner?.validator,
      owner?.signerIds,
    ),
    requests: [
      {
        kind: 'eip712',
        index: 0,
        purpose: 'destinationAuthorization',
        artifactId: ARTIFACT_ID,
        signatureFormat: 'account',
        payload,
        validationChain: input.input.chain,
        shape: 'hex',
        exposedForIndependentSigning: independent,
      },
    ],
    artifacts: [
      {
        id: ARTIFACT_ID,
        usage: payload.usage,
        payloadId: payload.id,
        cardinality: 'one',
        shape: 'hex',
        exposedForIndependentSigning: independent,
      },
    ],
  }
}
