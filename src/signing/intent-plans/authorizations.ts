import type { Hex } from 'viem'
import type { AccountRuntime, AccountRuntimePort } from '../../accounts/adapter'
import type { EvmChainReference } from '../../chains/types'
import { defineValidator } from '../../modules/validators/definition'
import {
  buildQuorumMerkleTree,
  getQuorumMerkleRootSignableHash,
} from '../../modules/validators/quorum'
import { ecdsaSignerId } from '../../modules/validators/signer-id'
import type { ResolvedSessionSignerSet } from '../../modules/validators/smart-sessions/types'
import type { ResolvedValidatorDefinition } from '../../modules/validators/types'
import {
  createAccountSigningContext,
  getAccountSignatureEnvelope,
  getSigningValidatorCodec,
  getSigningValidatorFactors,
  type SigningContext,
} from '../context'
import { resolveAccountValidatorSignableHash } from '../hash'
import { createValidatorSigningTasks, signingTopology } from '../plan'
import {
  type AccountTypedDataSigningRoute,
  resolveAccountTypedDataSigning,
} from '../typed-data'
import type {
  ArtifactAssemblyPlan,
  OwnerSignerSelection,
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
  IntentSigningRequest,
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
    readonly signers?: OwnerSignerSelection | { readonly kind: 'smart-session' }
  },
): Promise<{
  readonly outputs: Readonly<Record<string, SigningArtifact>>
  readonly transcript: SigningTranscript
}> {
  const runtime = await context.account.forChain(authorizations.chain)
  const ownerSelection =
    authorizations.signers?.kind === 'owner'
      ? authorizations.signers
      : undefined
  const signerInvoker = authorizations.resolvedSessions
    ? createIntentSessionSignerInvoker(authorizations, context.signerInvoker)
    : context.signerInvoker
  const signing = createAccountSigningContext({
    runtime,
    purpose: 'intent',
    signerInvoker,
    ...(ownerSelection ? { selection: ownerSelection } : {}),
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
  ownerValidator?: ResolvedValidatorDefinition,
  selectedSignerIds?: readonly string[],
): Pick<IntentSigningInput, 'configuredTopology' | 'effectiveSelection'> {
  if (sessions) {
    return signingTopology(
      defineValidator(
        requireSession(sessions).session.owners,
        'smart-session-validator',
      ),
    )
  }
  const selectedOwner = ownerValidator ?? runtime.construction.owner
  if (selectedOwner) return signingTopology(selectedOwner, selectedSignerIds)
  return {
    configuredTopology: {
      rootValidatorId: 'eoa',
      validators: [],
      threshold: 1,
    },
    effectiveSelection: {
      validatorIds: [],
      signerIds: runtime.construction.eoa
        ? [ecdsaSignerId(runtime.construction.eoa)]
        : [],
      threshold: 1,
    },
  }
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
  // A chain-agnostic origin is deliberately excluded: every leaf here is hashed
  // with its own chain id, so it would be bound to the leg the payload happens
  // to name. Routing it down the plain branch instead reaches the one refusal
  // in `resolveAccountTypedDataSigning`.
  const signable = prepared.signing.requests.filter(
    (request): request is Extract<IntentSigningRequest, { kind: 'eip712' }> =>
      request.kind === 'eip712' && !request.reuse,
  )
  const reused = prepared.signing.requests.filter(
    (request): request is Extract<IntentSigningRequest, { kind: 'eip712' }> =>
      request.kind === 'eip712' && Boolean(request.reuse),
  )
  const quorumMerkle =
    context.validator.kind === 'quorum' &&
    signable.length > 1 &&
    !signable.some(({ payload }) =>
      signatureSpansMultipleChains(payload.typedData),
    )
      ? buildQuorumMerkleTree(
          signable.map(({ payload }) => ({
            account: context.account.address,
            digest: resolveAccountValidatorSignableHash({
              hash: payload.id,
              chain: payload.chain,
              context,
            }),
          })),
        )
      : undefined
  const quorumRootHash = quorumMerkle
    ? getQuorumMerkleRootSignableHash({
        validator: context.validatorCapabilities.compatibilityKey.moduleAddress,
        root: quorumMerkle.root,
      })
    : undefined
  if (quorumMerkle && quorumRootHash) {
    const first = signable[0]!
    const route: AccountTypedDataSigningRoute = {
      material: { kind: 'message', message: { raw: quorumRootHash } },
      payloadKind: 'message',
      ecdsaInvocation: 'ecdsa-sign-message',
      webauthnInvocation: 'webauthn-sign-hash',
      erc7739: { kind: 'none' },
    }
    payloads[first.payload.id] = route.material
    stages.push(
      quorumMerkleSigningStage({
        requests: signable,
        payloadId: first.payload.id,
        context,
        route,
        proofs: quorumMerkle.operations,
      }),
    )
  } else {
    for (const request of signable) {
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
  }
  for (const request of reused) {
    const reuse = request.reuse!
    const stageId = quorumMerkle ? 'quorum-origins' : reuse.artifactId
    stages.push({
      id: request.artifactId,
      checkpoint: { kind: 'none', id: `${request.artifactId}:none` },
      priorOutputs: [
        {
          stageId,
          outputId: reuse.artifactId,
          selection: reuse.selection,
        },
      ],
      tasks: [],
      schedule: [],
      artifacts: [
        {
          id: request.artifactId,
          usage: request.payload.usage,
          input: {
            kind: 'reuse-artifact',
            stageId,
            artifactId: reuse.artifactId,
            selection: reuse.selection,
          },
          validatorCodec: { kind: 'none' },
          erc7739: { kind: 'none' },
          accountEnvelope: { kind: 'none' },
          erc6492: { kind: 'none' },
        },
      ],
    })
  }
  return { intent: prepared.signing, stages, payloads }
}

function quorumMerkleSigningStage(input: {
  readonly requests: readonly Extract<
    IntentSigningRequest,
    { kind: 'eip712' }
  >[]
  readonly payloadId: Hex
  readonly context: SigningContext
  readonly route: AccountTypedDataSigningRoute
  readonly proofs: readonly {
    readonly root: Hex
    readonly proof: readonly Hex[]
  }[]
}): IntentSigningStageInput {
  const tasks = createValidatorSigningTasks({
    validator: input.context.validator,
    signerReferences: input.context.signerReferences,
    taskPrefix: 'quorum-root',
    ecdsaInvocation: input.route.ecdsaInvocation,
    webauthnInvocation: input.route.webauthnInvocation,
    selectedSignerIds: input.context.effectiveSigners.signerIds,
  }).map(
    (task): SigningTaskTemplate => ({
      ...task,
      payload: { source: 'plan-payload', payloadId: input.payloadId },
    }),
  )
  const validatorCodec = getSigningValidatorCodec(
    input.context,
    input.route.payloadKind,
  )
  return {
    id: 'quorum-origins',
    checkpoint: { kind: 'none', id: 'quorum-origins:none' },
    priorOutputs: [],
    tasks,
    schedule: [
      {
        id: 'quorum-root:signers',
        execution: 'parallel',
        taskIds: tasks.map(({ id }) => id),
      },
    ],
    artifacts: input.requests.map((request, index) => ({
      id: request.artifactId,
      usage: request.payload.usage,
      input: { kind: 'task-results', taskIds: tasks.map(({ id }) => id) },
      validatorCodec,
      quorumMerkleProof: input.proofs[index],
      erc7739: { kind: 'none' },
      accountEnvelope: getAccountSignatureEnvelope(input.context),
      erc6492: { kind: 'none' },
    })),
  }
}

function signingStage(input: {
  readonly id: string
  readonly payloadId: Hex
  readonly chain: import('../../chains/types').EvmChainReference
  readonly usage: SignatureUsage
  readonly context: SigningContext
  readonly route: AccountTypedDataSigningRoute
  readonly quorumMerkleProof?: {
    readonly root: Hex
    readonly proof: readonly Hex[]
  }
  readonly reuseStageId?: string
}): IntentSigningStageInput {
  const direct = input.context.account.definition.kind === 'eoa'
  const tasks = input.reuseStageId
    ? []
    : direct
      ? eoaTask(input)
      : createValidatorSigningTasks({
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
    input: input.reuseStageId
      ? {
          kind: 'reuse-artifact',
          stageId: input.reuseStageId,
          artifactId: input.reuseStageId,
          selection: 'whole',
        }
      : { kind: 'task-results', taskIds: tasks.map(({ id }) => id) },
    validatorCodec: input.reuseStageId
      ? { kind: 'none' }
      : direct
        ? { kind: 'none' }
        : getSigningValidatorCodec(input.context, input.route.payloadKind),
    ...(!direct &&
    !input.reuseStageId &&
    input.context.validator.kind === 'multi-factor'
      ? {
          validatorFactors: getSigningValidatorFactors(
            input.context,
            input.route.payloadKind,
          ),
        }
      : {}),
    ...(input.quorumMerkleProof
      ? { quorumMerkleProof: input.quorumMerkleProof }
      : {}),
    erc7739: input.route.erc7739,
    accountEnvelope: direct
      ? { kind: 'none' }
      : getAccountSignatureEnvelope(input.context),
    erc6492: { kind: 'none' },
  }
  return {
    id: input.id,
    checkpoint: { kind: 'none', id: `${input.id}:none` },
    priorOutputs: input.reuseStageId
      ? [
          {
            stageId: input.reuseStageId,
            outputId: input.reuseStageId,
            selection: 'whole',
          },
        ]
      : [],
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

function eoaTask(input: {
  readonly id: string
  readonly payloadId: Hex
  readonly chain: import('../../chains/types').EvmChainReference
  readonly context: SigningContext
}): readonly SigningTaskTemplate[] {
  const signer = Object.values(input.context.signerReferences)[0]
  if (!signer) throw new Error('EOA signer is missing')
  return [
    {
      id: `${input.id}:eoa`,
      signer,
      role: 'owner',
      chain: input.chain,
      invocationKind: 'ecdsa-sign-typed-data',
      payload: { source: 'plan-payload', payloadId: input.payloadId },
    },
  ]
}
