import { type Hex, hashTypedData, type TypedDataDefinition } from 'viem'
import {
  K1_DEFAULT_VALIDATOR_ADDRESS,
  startaleEip712Domain,
} from '../accounts/adapters/startale'
import { EoaSigningNotSupportedError } from '../accounts/error'
import type { EvmChainReference } from '../chains/types'
import { assembleAccountSignature } from './assemble'
import type { SigningContext } from './context'
import { executeSigningPlan } from './execute'
import { resolveAccountValidatorSignableHash } from './hash'
import { createSingleStageSigningPlan } from './plan'
import { hashErc7739TypedData } from './protocols/erc7739'
import type {
  ArtifactAssemblyPlan,
  ConfiguredValidatorTopology,
  EffectiveSignerSelection,
  PayloadSigningTask,
  SigningCheckpointPort,
  SigningPayloadMaterial,
  SigningPlan,
  SigningTranscript,
} from './types'

export interface TypedDataSigningPlanInput {
  readonly typedData: TypedDataDefinition
  readonly signingMaterial?: SigningPayloadMaterial
  readonly chain: EvmChainReference
  readonly configuredTopology: ConfiguredValidatorTopology
  readonly effectiveSelection: EffectiveSignerSelection
  readonly tasks: readonly PayloadSigningTask[]
  readonly route: Omit<
    ArtifactAssemblyPlan,
    'id' | 'stageId' | 'input' | 'usage'
  >
  readonly checkpoint?: Extract<
    import('./types').SigningReadCheckpoint,
    { readonly kind: 'account-deployment' }
  >
}

export interface AccountTypedDataSigningRoute {
  readonly material: SigningPayloadMaterial
  readonly payloadKind: 'message' | 'typed-data'
  readonly ecdsaInvocation: 'ecdsa-sign-message' | 'ecdsa-sign-typed-data'
  readonly webauthnInvocation: 'webauthn-sign-hash' | 'webauthn-sign-typed-data'
  readonly erc7739: ArtifactAssemblyPlan['erc7739']
}

function startaleEnvelopeVersion(context: SigningContext) {
  const envelope = context.accountCapabilities.signatureEnvelope
  if (envelope.kind !== 'startale') {
    throw new Error('Expected Startale signature envelope')
  }
  return envelope.version
}

export function resolveAccountTypedDataSigning(input: {
  readonly typedData: TypedDataDefinition
  readonly chain: EvmChainReference
  readonly context: SigningContext
  /**
   * Hash presented to the smart account's ERC-1271 entry point. Defaults to
   * the EIP-712 hash of `typedData`.
   */
  readonly validationHash?: Hex
}): AccountTypedDataSigningRoute {
  const payload = input.validationHash ?? hashTypedData(input.typedData)
  const accountKind = input.context.account.definition.kind
  const startaleK1 =
    accountKind === 'startale' &&
    input.context.validatorCapabilities.compatibilityKey.moduleAddress.toLowerCase() ===
      K1_DEFAULT_VALIDATOR_ADDRESS.toLowerCase()
  const requiresRawHash =
    accountKind === 'kernel' || input.context.validator.kind === 'quorum'
  const messagePayload = requiresRawHash
    ? resolveAccountValidatorSignableHash({
        hash: payload,
        chain: input.chain,
        context: input.context,
      })
    : startaleK1
      ? hashErc7739TypedData({
          typedData: input.typedData,
          verifierDomain: startaleEip712Domain(
            input.context.account.address,
            input.chain.id,
            startaleEnvelopeVersion(input.context),
          ),
        })
      : input.context.validatorCapabilities.supportsEip712
        ? undefined
        : payload
  return messagePayload
    ? {
        material: { kind: 'message', message: { raw: messagePayload } },
        payloadKind: 'message',
        ecdsaInvocation: 'ecdsa-sign-message',
        webauthnInvocation: 'webauthn-sign-hash',
        erc7739: startaleK1
          ? { kind: 'wrap-typed-data', typedData: input.typedData }
          : { kind: 'none' },
      }
    : {
        material: { kind: 'typed-data', typedData: input.typedData },
        payloadKind: 'typed-data',
        ecdsaInvocation: 'ecdsa-sign-typed-data',
        webauthnInvocation: 'webauthn-sign-typed-data',
        erc7739: { kind: 'none' },
      }
}

export function createTypedDataSigningPlan(
  input: TypedDataSigningPlanInput,
): SigningPlan {
  return createSingleStageSigningPlan({
    kind: 'account-typed-data',
    payload: { kind: 'typed-data', id: hashTypedData(input.typedData) },
    configuredTopology: input.configuredTopology,
    effectiveSelection: input.effectiveSelection,
    stageId: 'typed-data',
    ...(input.checkpoint ? { checkpoint: input.checkpoint } : {}),
    chain: input.chain,
    tasks: input.tasks,
    artifacts: [
      {
        id: 'typed-data-signature',
        usage: 'erc1271',
        ...input.route,
      },
    ],
  })
}

export async function signAccountTypedData(input: {
  readonly planInput: TypedDataSigningPlanInput
  readonly context: SigningContext
  readonly checkpoints: SigningCheckpointPort
}): Promise<{
  readonly signature: Hex
  readonly transcript: SigningTranscript
}> {
  if (input.context.account.definition.kind === 'eoa') {
    throw new EoaSigningNotSupportedError('packed signatures')
  }
  const plan = createTypedDataSigningPlan(input.planInput)
  const transcript = await executeSigningPlan({
    plan,
    payloads: {
      [plan.payload.id]: input.planInput.signingMaterial ?? {
        kind: 'typed-data',
        typedData: input.planInput.typedData,
      },
    },
    checkpoints: input.checkpoints,
    signerInvoker: input.context.signerInvoker,
    assembleStage: (stage) => assembleAccountSignature(stage, input.context),
  })
  const signature = transcript.stages[0].outputs['typed-data-signature']
  return { signature, transcript }
}
