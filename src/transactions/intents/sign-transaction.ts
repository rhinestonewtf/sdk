import type { Hex } from 'viem'
import type { SigningProof } from '../../clients/orchestrator/public'
import {
  IndependentSigningNotSupportedError,
  InvalidOwnerSigningOptionsError,
  UnknownOwnerError,
  UnsupportedSigningRequestError,
} from '../../errors/execution'
import { encodeValidatorId } from '../../modules/validators/multi-factor'
import {
  createAccountSigningContext,
  type SigningContext,
} from '../../signing/context'
import { executeSigningPlan } from '../../signing/execute'
import {
  buildIntentPlanInput,
  signIntentAuthorizations,
} from '../../signing/intent-plans/authorizations'
import {
  assembleIndependentIntentArtifact,
  type IndependentOwnerDescriptor,
  type IndependentOwnerSignature,
  type IndependentOwnerSignatureData,
} from '../../signing/intent-plans/independent'
import {
  createIntentSigningPlan,
  projectIndependentSigning,
} from '../../signing/intent-plans/plan'
import type { IntentSigningRequest } from '../../signing/intent-plans/types'
import type {
  OwnerPasskeySignature,
  RawSignerResult,
  SigningArtifact,
} from '../../signing/types'
import { assembleProofVector, requestSetId } from './proofs'
import type {
  IndexedProofContribution,
  IntentWorkflowContext,
  PreparedIntent,
  SignedIntent,
} from './types'

export async function signIntent<CompatibilityConfig>(
  context: IntentWorkflowContext<CompatibilityConfig>,
  prepared: PreparedIntent<CompatibilityConfig>,
): Promise<SignedIntent<CompatibilityConfig>> {
  const { outputs, transcript } = await signIntentAuthorizations(context, {
    chain: prepared.accountChain,
    signing: prepared.signing,
    resolvedSessions: prepared.resolvedSessions,
    sessionEnvironment: prepared.sessionEnvironment,
    signers: prepared.input.signers,
  })
  return {
    prepared,
    proofs: await collectOrderedProofs(context, prepared, outputs),
    transcript,
  }
}

/**
 * Builds the proof vector in quote order, one entry per signing request.
 *
 * Delegation proofs are collected here rather than by a separate caller step:
 * a quote that asks for one is not signed without it, and there is no order to
 * reconstruct later from a bag of authorisations.
 */
async function collectOrderedProofs<CompatibilityConfig>(
  context: IntentWorkflowContext<CompatibilityConfig>,
  prepared: PreparedIntent<CompatibilityConfig>,
  outputs: Readonly<Record<string, SigningArtifact>>,
): Promise<readonly SigningProof[]> {
  const proofs: SigningProof[] = []
  for (const request of prepared.signing.requests) {
    switch (request.kind) {
      case 'eip712':
        proofs.push(eip712Proof(outputs[request.artifactId], request.index))
        break
      case 'eip7702': {
        const authorization = await context.signDelegation({
          chainId: request.chainId,
          contract: request.contract,
        })
        proofs.push({
          kind: 'eip7702',
          nonce: authorization.nonce,
          signature: {
            r: authorization.r,
            s: authorization.s,
            yParity: (authorization.yParity ?? 0) === 1 ? 1 : 0,
          },
        })
        break
      }
      default:
        throw new UnsupportedSigningRequestError({
          index: request.index,
          payloadKind:
            request.kind === 'unsupported' ? request.payloadKind : request.kind,
        })
    }
  }
  return proofs
}

function eip712Proof(
  artifact: SigningArtifact | undefined,
  index: number,
): SigningProof {
  if (typeof artifact === 'string') {
    return { kind: 'eip712', signature: artifact }
  }
  // A session origin carries both encodings of the one message in one proof;
  // the halves are never swapped, and they are never split across two slots.
  if (artifact && 'preClaimSig' in artifact) {
    return {
      kind: 'eip712',
      signature: {
        preClaim: artifact.preClaimSig,
        notarizedClaim: artifact.notarizedClaimSig,
      },
    }
  }
  throw new Error(`Intent proof for signing request ${index} is missing`)
}

export async function signIntentAsOwner<CompatibilityConfig>(
  context: IntentWorkflowContext<CompatibilityConfig>,
  prepared: PreparedIntent<CompatibilityConfig>,
  selection: {
    readonly signerId: string
    readonly validatorId?: number | Hex
  },
): Promise<IndependentOwnerSignature> {
  const { signing, planInput } = await createIndependentSigningInput(
    context,
    prepared,
  )
  const owner = findIndependentOwner(signing, selection)
  const { plan } = projectIndependentSigning(
    createIntentSigningPlan(planInput),
    [selection.signerId],
    [`${owner.ownerId}`],
  )
  const transcript = await executeSigningPlan({
    plan,
    payloads: planInput.payloads,
    checkpoints: context.checkpoints,
    signerInvoker: signing.signerInvoker,
    assembleStage: () => ({}),
  })
  // Whether the plan packed the payloads into one Merkle ceremony is the
  // plan's decision, not one to re-derive here: look for the stage it would
  // have produced and fall back to the per-request stages when it did not.
  const quorumRootStage =
    signing.validator.kind === 'quorum'
      ? transcript.stages.find(
          ({ stage: materialized }) =>
            materialized.stageId === 'quorum-origins',
        )
      : undefined
  const quorumRootResult = quorumRootStage
    ? Object.entries(quorumRootStage.results).find(([taskId]) =>
        taskId.includes(owner.ownerId),
      )?.[1]
    : undefined
  const results = independentSlots(prepared).map((request) => {
    const stage = quorumRootStage
      ? undefined
      : transcript.stages.find(
          ({ stage: materialized }) =>
            materialized.stageId === request.artifactId,
        )
    return (
      quorumRootResult ??
      (stage
        ? Object.entries(stage.results).find(([taskId]) =>
            taskId.includes(owner.ownerId),
          )?.[1]
        : undefined)
    )
  })
  const signature: IndependentOwnerSignatureData =
    owner.kind === 'ecdsa'
      ? {
          kind: 'ecdsa',
          signer: owner.identity,
          slots: results.map((result) => independentEcdsaSlot(owner, result)),
        }
      : {
          kind: 'passkey',
          publicKey: owner.identity,
          slots: results.map((result) => independentPasskeySlot(owner, result)),
        }
  return owner.factorPublicId === undefined
    ? { intentId: prepared.quote.intentId, ...signature }
    : {
        intentId: prepared.quote.intentId,
        kind: 'multi-factor',
        validatorId: owner.factorPublicId,
        signature,
      }
}

export async function assembleIntent<CompatibilityConfig>(
  context: IntentWorkflowContext<CompatibilityConfig>,
  prepared: PreparedIntent<CompatibilityConfig>,
  signatures: readonly IndependentOwnerSignature[],
  options?: { readonly proofs?: readonly IndexedProofContribution[] },
): Promise<SignedIntent<CompatibilityConfig>> {
  const { signing, planInput } = await createIndependentSigningInput(
    context,
    prepared,
  )
  const plan = createIntentSigningPlan(planInput)
  const owners = independentOwners(signing)
  const slots = independentSlots(prepared)
  const assembled = Object.fromEntries(
    slots.map((request, slotIndex) => {
      const artifact = plan.stages
        .flatMap(({ artifacts }) => artifacts)
        .find(({ id }) => id === request.artifactId)
      if (!artifact) {
        throw new Error(
          `Intent ${request.artifactId} assembly route is missing`,
        )
      }
      return [
        request.artifactId,
        assembleIndependentIntentArtifact({
          intentId: prepared.quote.intentId,
          slotIndex,
          slotCount: slots.length,
          signatures,
          owners,
          artifact,
          context: signing,
        }),
      ]
    }),
  )
  const local = new Map<number, SigningProof>()
  for (const request of prepared.signing.requests) {
    if (request.kind !== 'eip712') continue
    const source = request.reuse?.artifactId ?? request.artifactId
    const signature = assembled[source]
    // Anything the owners could not produce — a target execution payload, a
    // requested delegation — has to arrive as an indexed contribution instead
    // of being quietly dropped from the vector.
    if (!signature) continue
    local.set(request.index, { kind: 'eip712', signature })
  }
  return {
    prepared,
    proofs: assembleProofVector({
      intentId: prepared.quote.intentId,
      requestSetId: requestSetId(prepared.quote.signingRequests),
      requests: prepared.signing.requests,
      local,
      ...(options?.proofs ? { contributions: options.proofs } : {}),
    }),
    transcript: {
      planKind: 'intent-full',
      payloadId: plan.payload.id,
      stages: [],
    },
  }
}

/**
 * The request slots an independent owner signs, in order. Reused slots are not
 * among them: they are satisfied by the signature of the slot they reuse.
 */
function independentSlots<CompatibilityConfig>(
  prepared: PreparedIntent<CompatibilityConfig>,
): readonly Extract<IntentSigningRequest, { kind: 'eip712' }>[] {
  return prepared.signing.requests.filter(
    (request): request is Extract<IntentSigningRequest, { kind: 'eip712' }> =>
      request.kind === 'eip712' && request.exposedForIndependentSigning,
  )
}

async function createIndependentSigningInput<CompatibilityConfig>(
  context: IntentWorkflowContext<CompatibilityConfig>,
  prepared: PreparedIntent<CompatibilityConfig>,
) {
  if (prepared.resolvedSessions) {
    throw new IndependentSigningNotSupportedError()
  }
  const runtime = await context.account.forChain(prepared.accountChain)
  const signing = createAccountSigningContext({
    runtime,
    purpose: 'intent',
    signerInvoker: context.signerInvoker,
    ...(prepared.input.signers?.kind === 'owner'
      ? { selection: prepared.input.signers }
      : {}),
  })
  if (!signing.validatorCapabilities.supportsIndependentSigning) {
    throw new IndependentSigningNotSupportedError()
  }
  return {
    signing,
    planInput: buildIntentPlanInput(prepared, signing),
  }
}

type IndexedIndependentOwner = IndependentOwnerDescriptor & {
  readonly signerId: string
}

function independentOwners(
  context: SigningContext,
): readonly IndexedIndependentOwner[] {
  if (context.validator.kind !== 'multi-factor') {
    return context.validator.owners.map((owner) => independentOwner(owner))
  }
  return context.validator.validators.flatMap((factor) =>
    factor.owners.map((owner) =>
      independentOwner(owner, factor.id, factor.publicId),
    ),
  )
}

function findIndependentOwner(
  context: SigningContext,
  selection: {
    readonly signerId: string
    readonly validatorId?: number | Hex
  },
): IndexedIndependentOwner {
  if (context.validator.kind !== 'multi-factor') {
    if (selection.validatorId !== undefined) {
      throw new InvalidOwnerSigningOptionsError({
        context: { validatorId: selection.validatorId },
      })
    }
    const owner = independentOwners(context).find(
      (candidate) => candidate.signerId === selection.signerId,
    )
    if (!owner) throw unknownOwner(selection)
    return owner
  }
  if (selection.validatorId === undefined) {
    throw new InvalidOwnerSigningOptionsError({
      context: { validatorId: selection.validatorId },
    })
  }
  const factor = context.validator.validators.find((candidate) =>
    sameValidatorId(candidate.publicId, selection.validatorId!),
  )
  if (!factor) {
    throw new InvalidOwnerSigningOptionsError({
      context: { validatorId: selection.validatorId },
    })
  }
  const owner = independentOwners(context).find(
    (candidate) =>
      candidate.factorId === factor.id &&
      candidate.signerId === selection.signerId,
  )
  if (!owner) throw unknownOwner(selection)
  return owner
}

function sameValidatorId(left: number | Hex, right: number | Hex): boolean {
  try {
    return (
      encodeValidatorId(left).toLowerCase() ===
      encodeValidatorId(right).toLowerCase()
    )
  } catch {
    return false
  }
}

function unknownOwner(selection: {
  readonly signerId: string
  readonly validatorId?: number | Hex
}): UnknownOwnerError {
  const [kind, identity] = selection.signerId.split(':', 2)
  return new UnknownOwnerError({
    context: {
      ...(kind === 'webauthn' ? { publicKey: identity } : { signer: identity }),
      ...(selection.validatorId === undefined
        ? {}
        : { validatorId: selection.validatorId }),
    },
  })
}

function independentOwner(
  owner: import('../../modules/validators/types').ValidatorOwner,
  factorId?: string,
  factorPublicId?: number | Hex,
): IndexedIndependentOwner {
  return {
    ownerId: owner.id,
    signerId: owner.signerId,
    identity:
      owner.kind === 'webauthn'
        ? owner.account.publicKey
        : owner.account.address,
    kind: owner.kind === 'webauthn' ? 'webauthn' : 'ecdsa',
    ...(factorId ? { factorId } : {}),
    ...(factorPublicId === undefined ? {} : { factorPublicId }),
  }
}

function independentEcdsaSlot(
  owner: IndependentOwnerDescriptor,
  result: RawSignerResult | undefined,
): Hex {
  if (result?.kind !== 'ecdsa-signature') {
    throw new Error(`Independent owner ${owner.ownerId} did not sign`)
  }
  return result.signature
}

function independentPasskeySlot(
  owner: IndependentOwnerDescriptor,
  result: RawSignerResult | undefined,
): OwnerPasskeySignature {
  if (result?.kind !== 'webauthn-assertion') {
    throw new Error(`Independent owner ${owner.ownerId} did not sign`)
  }
  return {
    signature: result.signature,
    webauthn: {
      authenticatorData: result.authenticatorData,
      challengeIndex: result.challengeIndex,
      clientDataJSON: result.clientDataJSON,
      typeIndex: result.typeIndex,
      userVerificationRequired: result.userVerificationRequired,
    },
  }
}
