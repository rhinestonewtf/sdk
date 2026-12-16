import {
  type Address,
  type Hex,
  hashTypedData,
  type TypedDataDefinition,
} from 'viem'
import { executeSigningPlan } from './execute'
import type {
  ConfiguredValidatorTopology,
  EffectiveSignerSelection,
  PayloadSigningTask,
  SignerInvocationPort,
  SignerReference,
  SigningCheckpointPort,
  SigningPayloadRegistry,
  SigningPlan,
  SigningTranscript,
} from './types'

export interface NexusEip7702InitPlanInput {
  readonly typedData: TypedDataDefinition
  readonly signer: SignerReference
}

export function createNexusEip7702InitTypedData(input: {
  readonly contract: Address
  readonly initData: Hex
}): TypedDataDefinition {
  return {
    domain: { name: 'Nexus', version: '1.2.0' },
    types: {
      Initialize: [
        { name: 'nexus', type: 'address' },
        { name: 'chainIds', type: 'uint256[]' },
        { name: 'initData', type: 'bytes' },
      ],
    },
    primaryType: 'Initialize',
    message: {
      nexus: input.contract,
      chainIds: [0n],
      initData: input.initData,
    },
  }
}

export function createNexusEip7702InitPlan(
  input: NexusEip7702InitPlanInput,
): SigningPlan {
  const payloadId = hashTypedData(input.typedData)
  return directSigningPlan({
    kind: 'nexus-eip7702-init',
    payload: { kind: 'typed-data', id: payloadId },
    stageId: 'nexus-eip7702-init',
    task: {
      id: 'nexus-eip7702-init-signer',
      signer: input.signer,
      role: 'owner',
      invocationKind: 'ecdsa-sign-typed-data',
      payload: { source: 'plan-payload', payloadId },
    },
    artifactId: 'nexus-eip7702-init-signature',
  })
}

export async function signNexusEip7702Init(input: {
  readonly planInput: NexusEip7702InitPlanInput
  readonly signerInvoker: SignerInvocationPort
  readonly checkpoints: SigningCheckpointPort
}): Promise<{
  readonly signature: Hex
  readonly transcript: SigningTranscript
}> {
  const plan = createNexusEip7702InitPlan(input.planInput)
  const transcript = await executeDirectPlan({
    plan,
    payloads: {
      [plan.payload.id]: {
        kind: 'typed-data',
        typedData: input.planInput.typedData,
      },
    },
    signerInvoker: input.signerInvoker,
    checkpoints: input.checkpoints,
    artifactId: 'nexus-eip7702-init-signature',
  })
  const signature = transcript.stages[0].outputs[
    'nexus-eip7702-init-signature'
  ] as Hex
  return { signature, transcript }
}

function directSigningPlan(input: {
  readonly kind: SigningPlan['kind']
  readonly payload: SigningPlan['payload']
  readonly stageId: string
  readonly task: SigningPlan['stages'][number]['taskTemplates'][number]
  readonly artifactId: string
}): SigningPlan {
  return {
    version: 1,
    kind: input.kind,
    payload: input.payload,
    configuredTopology: emptyTopology,
    effectiveSelection: emptySelection,
    stages: [
      {
        id: input.stageId,
        checkpoint: { kind: 'none', id: `${input.stageId}-no-read` },
        priorOutputs: [],
        taskTemplates: [input.task],
        schedule: [
          {
            id: `${input.stageId}-signer`,
            execution: 'serial',
            taskIds: [input.task.id],
          },
        ],
        artifacts: [
          {
            id: input.artifactId,
            stageId: input.stageId,
            usage: 'erc1271',
            input: { kind: 'task-results', taskIds: [input.task.id] },
            validatorCodec: { kind: 'none' },
            erc7739: { kind: 'none' },
            accountEnvelope: { kind: 'none' },
            erc6492: { kind: 'none' },
          },
        ],
      },
    ],
    publicOutputs: [
      {
        id: input.artifactId,
        source: { kind: 'artifact', artifactId: input.artifactId },
        exposedForIndependentSigning: false,
      },
    ],
  }
}

async function executeDirectPlan(input: {
  readonly plan: SigningPlan
  readonly payloads: SigningPayloadRegistry
  readonly signerInvoker: SignerInvocationPort
  readonly checkpoints: SigningCheckpointPort
  readonly artifactId: string
}): Promise<SigningTranscript> {
  return executeSigningPlan({
    plan: input.plan,
    payloads: input.payloads,
    signerInvoker: input.signerInvoker,
    checkpoints: input.checkpoints,
    assembleStage: ({ results }) => {
      const result = Object.values(results)[0]
      if (result?.kind !== 'ecdsa-signature') {
        throw new Error('Direct signing task did not return an ECDSA signature')
      }
      return { [input.artifactId]: result.signature }
    },
  })
}

const emptyTopology: ConfiguredValidatorTopology = {
  rootValidatorId: 'none',
  validators: [],
  threshold: 0,
}

const emptySelection: EffectiveSignerSelection = {
  validatorIds: [],
  signerIds: [],
  threshold: 0,
}

export type { PayloadSigningTask }
