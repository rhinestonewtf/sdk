import {
  type Address,
  bytesToHex,
  getAddress,
  type Hex,
  hashTypedData,
  hexToBigInt,
  isAddressEqual,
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
  supportsSignedExpiry,
} from '../../modules/intent-executor'
import type { ResolvedModule } from '../../modules/types'
import { defineValidator } from '../../modules/validators/definition'
import { resolveValidator } from '../../modules/validators/resolve'
import {
  getPermissionIdFromData,
  getSessionData,
} from '../../modules/validators/smart-sessions/digest'
import { SUDO_POLICY_ADDRESS } from '../../modules/validators/smart-sessions/policies/addresses'
import {
  SMART_SESSIONS_FALLBACK_TARGET_FLAG,
  SMART_SESSIONS_FALLBACK_TARGET_SELECTOR_FLAG,
} from '../../modules/validators/smart-sessions/resolve'
import type {
  ResolvedSessionSignerSet,
  Session,
} from '../../modules/validators/smart-sessions/types'
import {
  intentSigningTopology,
  signIntentAuthorizations,
} from '../../signing/intent-plans/authorizations'
import { readSessionEnabled } from '../../signing/intent-plans/session'
import type { IntentSigningInput } from '../../signing/intent-plans/types'
import type {
  SignerInvocationPort,
  SigningCheckpointPort,
} from '../../signing/types'
import type { IntentSessionSelection } from './types'

type Environment = 'production' | 'development'

const INTENT_ID_DIGIT: Readonly<Record<Environment, number>> = {
  production: 4,
  development: 5,
}

const DEFAULT_EXPIRY_SECONDS = 120

const ARTIFACT_ID = 'operation'

export interface IntentExecutorOperationContext {
  readonly account: AccountRuntimePort
  readonly isModuleInstalled: (
    runtime: AccountRuntime,
    module: ResolvedModule,
  ) => Promise<boolean>
  readonly signerInvoker: SignerInvocationPort
  readonly checkpoints: SigningCheckpointPort
  readonly clock: { readonly now: () => number }
  readonly randomBytes?: (size: number) => Uint8Array
}

export interface IntentExecutorOperationInput {
  readonly chain: EvmChainReference
  readonly calls: readonly Call[]
  readonly expires?: number
  readonly grant?: IntentSessionSelection['byChain'][number]
}

export interface PreparedIntentExecutorOperation {
  readonly intentId: bigint
  readonly chain: EvmChainReference
  readonly operation: IntentExecutorOperation
  readonly typedData: TypedDataDefinition
  readonly digest: Hex
  readonly signing: IntentSigningInput
  readonly resolvedSessions?: Readonly<Record<number, ResolvedSessionSignerSet>>
  readonly sessionEnvironment?: Environment
}

export interface IntentExecutorLegCall {
  readonly to: Address
  readonly data: Hex
}

export async function prepareIntentExecutorOperation(
  context: IntentExecutorOperationContext,
  input: IntentExecutorOperationInput,
): Promise<PreparedIntentExecutorOperation> {
  const calls = operationCalls(input)
  const runtime = await context.account.forChain(input.chain)
  const intentExecutor = await requireIntentExecutor(context, runtime)
  const environment = runtime.construction.sessions.environment
  const expires = operationExpiry(input, environment, context.clock.now())
  const grant = await resolveOperationGrant(context, input, runtime)
  const sessions = grant ? { [input.chain.id]: grant } : undefined
  const intentId = createIntentId(environment, context.randomBytes)
  const operation: IntentExecutorOperation = {
    chainId: input.chain.id,
    intentExecutor,
    account: runtime.identity.address,
    nonce: intentId,
    signatureMode: grant ? 5 : 1,
    calls,
    ...(expires === undefined ? {} : { expires }),
  }
  const typedData = getSingleChainOpsTypedData(operation)
  const digest = hashTypedData(typedData)
  return {
    intentId,
    chain: input.chain,
    operation,
    typedData,
    digest,
    signing: operationSigningInput({
      runtime,
      chain: input.chain,
      intentId,
      typedData,
      digest,
      sessions,
    }),
    ...(sessions
      ? { resolvedSessions: sessions, sessionEnvironment: environment }
      : {}),
  }
}

export async function signIntentExecutorOperation(
  context: IntentExecutorOperationContext,
  prepared: PreparedIntentExecutorOperation,
): Promise<IntentExecutorLegCall> {
  const runtime = await context.account.forChain(prepared.chain)
  const intentExecutor = await requireIntentExecutor(context, runtime)
  if (
    !isAddressEqual(runtime.identity.address, prepared.operation.account) ||
    !isAddressEqual(intentExecutor, prepared.operation.intentExecutor)
  ) {
    throw new UnsupportedAccountCapabilityError(
      'The signing account changed. Prepare the execution again.',
    )
  }
  const grant = prepared.resolvedSessions?.[prepared.chain.id]
  if (grant) {
    assertSessionAuthority(grant.session)
    if (
      !grant.enableData &&
      !(await readSessionEnabled(
        context.checkpoints,
        runtime,
        prepared.chain,
        grant.session.permissionId,
      ))
    ) {
      throw new UnsupportedAccountCapabilityError(
        'The session is no longer enabled. Prepare the execution with a valid grant.',
      )
    }
  }
  const now = Math.floor(context.clock.now() / 1000)
  if (
    prepared.operation.expires !== undefined &&
    prepared.operation.expires <= now
  ) {
    throw new InvalidOperationExpiryError({
      chainId: prepared.chain.id,
      expires: Number(prepared.operation.expires),
      now,
      reason: 'invalid',
    })
  }
  const { outputs } = await signIntentAuthorizations(context, prepared)
  const signature = outputs[ARTIFACT_ID]
  if (typeof signature !== 'string') {
    throw new Error('IntentExecutor operation signature is missing')
  }
  return intentExecutorLegCall(prepared, signature)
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

async function requireIntentExecutor(
  context: IntentExecutorOperationContext,
  runtime: AccountRuntime,
): Promise<Address> {
  const { construction, adapter, identity } = runtime
  if (identity.definition.kind !== 'nexus') {
    throw new UnsupportedAccountCapabilityError(
      'Use a Nexus account for IntentExecutor signing.',
    )
  }
  if (construction.eoa) {
    const plan = adapter.getEip7702AdoptionPlan?.(construction)
    if (
      !plan ||
      runtime.code?.toLowerCase() !==
        `0xef0100${plan.contract.slice(2).toLowerCase()}`
    ) {
      throw new UnsupportedAccountCapabilityError(
        'This account needs an existing EIP-7702 delegation to the configured Nexus implementation on this chain.',
      )
    }
  } else if (!construction.deployed) {
    throw new UnsupportedAccountCapabilityError(
      'Deploy the Nexus account on this chain before preparing an execution.',
    )
  }
  const executor = getIntentExecutorModule(construction.sessions.environment)
  if (!(await context.isModuleInstalled(runtime, executor))) {
    throw new UnsupportedAccountCapabilityError(
      `Install IntentExecutor on account ${identity.address} on chain ${construction.chain.id} before preparing or signing an execution.`,
    )
  }
  return getAddress(executor.address)
}

function assertSessionAuthority(session: Session) {
  const [action] = session.actions
  const policy = action?.actionPolicies[0]
  if (
    session.actions.length !== 1 ||
    action?.actionTarget !== SMART_SESSIONS_FALLBACK_TARGET_FLAG ||
    action.actionTargetSelector !==
      SMART_SESSIONS_FALLBACK_TARGET_SELECTOR_FLAG ||
    action.actionPolicies.length !== 1 ||
    !policy ||
    !isAddressEqual(policy.policy, SUDO_POLICY_ADDRESS) ||
    policy.initData !== '0x' ||
    session.hasExplicitPermissions ||
    session.oneTimeUse ||
    session.swap ||
    session.claimPolicies.length ||
    session.settlementLayers?.length
  ) {
    throw new UnsupportedAccountCapabilityError(
      'Use a reusable sudo Smart Session for IntentExecutor signing.',
    )
  }
  const validator = resolveValidator(
    defineValidator(session.owners, 'session-validator'),
  )
  if (
    !isAddressEqual(session.sessionValidator, validator.address) ||
    session.sessionValidatorInitData !== validator.initData ||
    getPermissionIdFromData(getSessionData(session)) !== session.permissionId
  ) {
    throw new UnsupportedAccountCapabilityError(
      'The session grant does not match its owners. Prepare the execution with the original grant.',
    )
  }
}

function operationCalls(input: IntentExecutorOperationInput): readonly Call[] {
  if (input.calls.length === 0) {
    throw new UnsupportedAccountCapabilityError(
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

async function resolveOperationGrant(
  context: Pick<IntentExecutorOperationContext, 'checkpoints'>,
  input: IntentExecutorOperationInput,
  runtime: AccountRuntime,
): Promise<ResolvedSessionSignerSet | undefined> {
  if (!input.grant) return undefined
  const { session, enableData } = input.grant
  if (session.chain.id !== input.chain.id) {
    throw new UnsupportedAccountCapabilityError(
      `Supply a Smart Session grant for chain ${input.chain.id}.`,
    )
  }
  assertSessionAuthority(session)
  const enabled = await readSessionEnabled(
    context.checkpoints,
    runtime,
    input.chain,
    session.permissionId,
  )
  if (!enabled && !enableData) {
    throw new UnsupportedAccountCapabilityError(
      `The Smart Session is not enabled on chain ${input.chain.id}. Supply its enable data or enable the grant first.`,
    )
  }
  return {
    kind: 'smart-session',
    session,
    verifyExecutions: true,
    ...(!enabled && enableData ? { enableData } : {}),
  }
}

function operationSigningInput(input: {
  readonly runtime: AccountRuntime
  readonly chain: EvmChainReference
  readonly intentId: bigint
  readonly typedData: TypedDataDefinition
  readonly digest: Hex
  readonly sessions?: Readonly<Record<number, ResolvedSessionSignerSet>>
}): IntentSigningInput {
  const payload = {
    id: input.digest,
    chain: input.chain,
    typedData: input.typedData,
    usage: 'intent-destination' as const,
  }
  const independent = !input.sessions
  return {
    id: keccak256(stringToHex(input.intentId.toString())),
    preparedSignatureMode: input.sessions
      ? 'session-with-execution-verification'
      : 'default',
    ...intentSigningTopology(input.runtime, input.sessions),
    requests: [
      {
        kind: 'eip712',
        index: 0,
        purpose: 'destinationAuthorization',
        artifactId: ARTIFACT_ID,
        signatureFormat: 'account',
        payload,
        validationChain: input.chain,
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
