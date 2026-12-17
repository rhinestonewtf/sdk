import { type Hex, hashMessage, type SignableMessage } from 'viem'
import { EoaSigningNotSupportedError } from '../accounts/error'
import type { EvmChainReference } from '../chains/types'
import { assembleAccountSignature } from './assemble'
import type { SigningContext } from './context'
import { executeSigningPlan } from './execute'
import { createSingleStageSigningPlan } from './plan'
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

export interface MessageSigningPlanInput {
  readonly message: SignableMessage
  readonly signingMaterial?: Extract<
    SigningPayloadMaterial,
    { readonly kind: 'message' }
  >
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

export function createMessageSigningPlan(
  input: MessageSigningPlanInput,
): SigningPlan {
  return createSingleStageSigningPlan({
    kind: 'account-message',
    payload: { kind: 'message', id: hashMessage(input.message) },
    configuredTopology: input.configuredTopology,
    effectiveSelection: input.effectiveSelection,
    stageId: 'message',
    ...(input.checkpoint ? { checkpoint: input.checkpoint } : {}),
    chain: input.chain,
    tasks: input.tasks,
    artifacts: [
      {
        id: 'message-signature',
        usage: 'erc1271',
        ...input.route,
      },
    ],
  })
}

export async function signAccountMessage(input: {
  readonly planInput: MessageSigningPlanInput
  readonly context: SigningContext
  readonly checkpoints: SigningCheckpointPort
}): Promise<{
  readonly signature: Hex
  readonly transcript: SigningTranscript
}> {
  if (input.context.account.definition.kind === 'eoa') {
    throw new EoaSigningNotSupportedError('packed signatures')
  }
  const plan = createMessageSigningPlan(input.planInput)
  const transcript = await executeSigningPlan({
    plan,
    payloads: {
      [plan.payload.id]: {
        kind: 'message',
        message:
          input.planInput.signingMaterial?.message ??
          ({ raw: plan.payload.id } as const),
      },
    },
    checkpoints: input.checkpoints,
    signerInvoker: input.context.signerInvoker,
    assembleStage: (stage) => assembleAccountSignature(stage, input.context),
  })
  const signature = transcript.stages[0].outputs['message-signature']
  return { signature, transcript }
}
