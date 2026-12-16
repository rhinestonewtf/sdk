import type { Hex } from 'viem'
import type { AccountRuntime, AccountRuntimePort } from '../../accounts/adapter'
import type { EvmChainReference } from '../../chains/types'
import { defineValidator } from '../../modules/validators/definition'
import type { ResolvedSessionSignerSet } from '../../modules/validators/smart-sessions/types'
import {
  createAccountSigningContext,
  getAccountSignatureEnvelope,
  getSigningValidatorCodec,
  getSigningValidatorFactors,
  type SigningContext,
} from '../context'
import { createValidatorSigningTasks, signingTopology } from '../plan'
import {
  type AccountTypedDataSigningRoute,
  resolveAccountTypedDataSigning,
} from '../typed-data'
import type {
  ArtifactAssemblyPlan,
  SignatureUsage,
  SignerInvocationPort,
  SigningArtifact,
  SigningCheckpointPort,
  SigningPayloadRegistry,
  SigningTaskTemplate,
  SigningTranscript,
} from '../types'
import { signatureSpansMultipleChains } from './origin-chain'
import { executeIntentSigning } from './plan'
import {
  buildSessionIntentPlanInput,
  createIntentSessionSignerInvoker,
} from './session'
import type {
  IntentAuthorizations,
  IntentSigningInput,
  IntentSigningPlanCreationInput,
  IntentSigningStageInput,
} from './types'

export async function signIntentAuthorizations(
  context: {
    readonly account: AccountRuntimePort
    readonly signerInvoker: SignerInvocationPort
    readonly checkpoints: SigningCheckpointPort
  },
  authorizations: IntentAuthorizations & {
    readonly chain: EvmChainReference
  },
): Promise<{
  readonly outputs: Readonly<Record<string, SigningArtifact>>
  readonly transcript: SigningTranscript
}> {
  const runtime = await context.account.forChain(authorizations.chain)
  const signerInvoker = authorizations.resolvedSessions
    ? createIntentSessionSignerInvoker(authorizations, context.signerInvoker)
    : context.signerInvoker
  const signing = createAccountSigningContext({
    runtime,
    purpose: 'intent',
    signerInvoker,
  })
  const planInput = authorizations.resolvedSessions
    ? buildSessionIntentPlanInput(authorizations, signing)
    : buildIntentPlanInput(authorizations, signing)
  const transcript = await executeIntentSigning({
    planInput,
    context: signing,
    checkpoints: context.checkpoints,
  })
  const outputs = Object.assign(
    {},
    ...transcript.stages.map((stage) => stage.outputs),
  ) as Readonly<Record<string, SigningArtifact>>
  return { outputs, transcript }
}

export function intentSigningTopology(
  runtime: AccountRuntime,
  sessions?: IntentAuthorizations['resolvedSessions'],
): Pick<IntentSigningInput, 'configuredTopology' | 'effectiveSelection'> {
  if (sessions) {
    return signingTopology(
      defineValidator(
        requireSession(sessions).session.owners,
        'smart-session-validator',
      ),
    )
  }
  const owner = runtime.construction.owner
  if (!owner) throw new Error('Missing account owner')
  return signingTopology(owner)
}

function requireSession(
  sessions: Readonly<Record<number, ResolvedSessionSignerSet>>,
): ResolvedSessionSignerSet {
  const session = Object.values(sessions)[0]
  if (!session) throw new Error('Intent session selection is empty')
  return session
}

export function buildIntentPlanInput(
  prepared: Pick<IntentAuthorizations, 'signing'>,
  context: SigningContext,
): IntentSigningPlanCreationInput {
  const payloads: Record<Hex, SigningPayloadRegistry[Hex]> = {}
  const stages: IntentSigningStageInput[] = []
  for (const request of prepared.signing.requests) {
    const route = resolveAccountTypedDataSigning({
      typedData: request.payload.typedData,
      chain: request.payload.chain,
      context,
      validationHash: request.payload.id,
      spansMultipleChains: signatureSpansMultipleChains(
        request.payload.typedData,
      ),
    })
    payloads[request.payload.id] = route.material
    stages.push(
      signingStage({
        id: request.artifactId,
        payloadId: request.payload.id,
        chain: request.payload.chain,
        usage: request.payload.usage,
        context,
        route,
      }),
    )
  }
  return { intent: prepared.signing, stages, payloads }
}

function signingStage(input: {
  readonly id: string
  readonly payloadId: Hex
  readonly chain: import('../../chains/types').EvmChainReference
  readonly usage: SignatureUsage
  readonly context: SigningContext
  readonly route: AccountTypedDataSigningRoute
}): IntentSigningStageInput {
  const tasks = createValidatorSigningTasks({
    validator: input.context.validator,
    signerReferences: input.context.signerReferences,
    taskPrefix: input.id,
    ecdsaInvocation: input.route.ecdsaInvocation,
    webauthnInvocation: input.route.webauthnInvocation,
    selectedSignerIds: input.context.effectiveSigners.signerIds,
  }).map(
    (task): SigningTaskTemplate => ({
      ...task,
      chain: input.chain,
      payload: { source: 'plan-payload', payloadId: input.payloadId },
    }),
  )
  const artifact: Omit<ArtifactAssemblyPlan, 'stageId'> = {
    id: input.id,
    usage: input.usage,
    input: { kind: 'task-results', taskIds: tasks.map(({ id }) => id) },
    validatorCodec: getSigningValidatorCodec(
      input.context,
      input.route.payloadKind,
    ),
    ...(input.context.validator.kind === 'multi-factor'
      ? {
          validatorFactors: getSigningValidatorFactors(
            input.context,
            input.route.payloadKind,
          ),
        }
      : {}),
    erc7739: input.route.erc7739,
    accountEnvelope: getAccountSignatureEnvelope(input.context),
    erc6492: { kind: 'none' },
  }
  return {
    id: input.id,
    checkpoint: { kind: 'none', id: `${input.id}:none` },
    priorOutputs: [],
    tasks,
    schedule:
      tasks.length === 0
        ? []
        : [
            {
              id: `${input.id}:signers`,
              execution:
                input.context.validator.kind === 'multi-factor'
                  ? 'serial'
                  : 'parallel',
              taskIds: tasks.map(({ id }) => id),
            },
          ],
    artifacts: [artifact],
  }
}
