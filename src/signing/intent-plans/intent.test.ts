import { concat, type Hex, hashTypedData, type TypedDataDefinition } from 'viem'
import { describe, expect, test, vi } from 'vitest'
import type {
  AccountAdapter,
  AccountSignatureEnvelopeInput,
} from '../../accounts/adapter'
import type { SigningContext } from '../context'
import type { SignerInvocation, SignerReference } from '../types'
import {
  assembleIntentStage,
  assembleIntentValidatorArtifact,
} from './assemble'
import { createIntentSigningPlan, executeIntentSigning } from './plan'
import type {
  IntentSigningInput,
  IntentSigningPlanCreationInput,
} from './types'

const chain = { kind: 'evm' as const, id: 1, caip2: 'eip155:1' as const }
const destinationChain = {
  kind: 'evm' as const,
  id: 10,
  caip2: 'eip155:10' as const,
}
const account = '0x1111111111111111111111111111111111111111' as const
const validator = '0x3333333333333333333333333333333333333333' as const
const intentId = `0x${'44'.repeat(32)}` as Hex
const rawSignature = `0x${'55'.repeat(64)}1b` as Hex
const typedData = (id: number): TypedDataDefinition => ({
  domain: {
    name: 'Intent',
    version: '1',
    chainId: id,
    verifyingContract: account,
  },
  types: { Intent: [{ name: 'value', type: 'uint256' }] },
  primaryType: 'Intent',
  message: { value: BigInt(id) },
})
const topology = {
  rootValidatorId: 'owner-validator',
  validators: [{ id: 'owner-validator', ownerIds: ['owner/a'], threshold: 1 }],
  threshold: 1,
}
const selection = {
  validatorIds: ['owner-validator'],
  signerIds: ['owner'],
  threshold: 1,
}
const codec = {
  kind: 'ordered-threshold' as const,
  validator: { kind: 'validator' as const, address: validator },
  ownerOrder: ['owner/a'],
  threshold: 1,
  recoveryEncoding: 'validator-offset-4' as const,
}

type DeepMutable<T> = {
  -readonly [Key in keyof T]: DeepMutable<T[Key]>
}

function context(
  invoke: SigningContext['signerInvoker']['invoke'] = async () => ({
    kind: 'ecdsa-signature',
    signature: rawSignature,
  }),
): SigningContext {
  return {
    account: { definition: { kind: 'eoa' }, address: account },
    accountAdapter: {
      encodeSignatureEnvelope: ({
        validatorContribution,
      }: AccountSignatureEnvelopeInput) =>
        concat(['0xaa', validatorContribution]),
    } as unknown as AccountAdapter,
    accountCapabilities: {
      modular: true,
      supportsDeployment: true,
      supportsUserOperations: true,
      supportsEip7702Adoption: false,
      supportsSmartSessions: true,
      supportsOriginSignatureReuse: true,
      signatureEnvelope: { kind: 'nexus', validator },
    },
    validator: {
      kind: 'ecdsa',
      id: 'owner-validator',
      publicId: 0,
      module: { source: 'explicit', address: validator },
      owners: [],
      threshold: 1,
    },
    validatorCapabilities: {
      compatibilityKey: {
        validatorKind: 'ecdsa',
        moduleAddress: validator,
        accountProfile: 'test',
        purpose: 'intent',
      },
      payloadKinds: ['intent'],
      signatureModes: ['owner'],
      signerTopology: 'single',
      supportsOriginReuse: true,
      supportsEip712: true,
      recoveryEncoding: 'validator-offset-4',
      contributionCodec: codec,
    },
    effectiveSigners: selection,
    signerReferences: { owner: { id: 'owner', kind: 'ecdsa' } },
    signerInvoker: { has: () => true, invoke },
  }
}

/** Turns a reused slot into one that has to be signed in its own right. */
function withoutReuse(
  request: IntentSigningInput['requests'][number],
): IntentSigningInput['requests'][number] {
  const { reuse: _reuse, ...rest } = request
  return rest
}

function ownerIntent(): IntentSigningInput {
  const data = typedData(chain.id)
  const payload = { id: hashTypedData(data), chain, typedData: data }
  return {
    id: intentId,
    preparedSignatureMode: 'default',
    configuredTopology: topology,
    effectiveSelection: selection,
    requests: [
      {
        index: 0,
        purpose: 'originAuthorization',
        artifactId: 'request-0',
        payload: { ...payload, usage: 'intent-origin' },
        validationChain: payload.chain,
        shape: 'hex',
      },
      // The destination leg authorises the same payload under the same
      // authority, so its slot is satisfiable by the origin signature — it is
      // still its own slot in the proof vector.
      {
        index: 1,
        purpose: 'destinationAuthorization',
        artifactId: 'request-1',
        payload: { ...payload, usage: 'intent-destination' },
        validationChain: payload.chain,
        shape: 'hex',
        reuse: { artifactId: 'request-0', selection: 'whole' },
      },
    ],
    artifacts: [
      {
        id: 'request-0',
        usage: 'intent-origin',
        payloadId: payload.id,
        cardinality: 'one',
        shape: 'hex',
      },
      {
        id: 'request-1',
        usage: 'intent-destination',
        payloadId: payload.id,
        cardinality: 'one',
        shape: 'hex',
      },
    ],
  }
}

function ownerPlanInput(): IntentSigningPlanCreationInput {
  const intent = ownerIntent()
  const request = intent.requests[0]
  const payloadId = request.payload.id
  return {
    intent,
    payloads: {
      [payloadId]: {
        kind: 'typed-data',
        typedData: request.payload.typedData,
      },
    },
    stages: [
      {
        id: 'request-0',
        checkpoint: { kind: 'none', id: 'request-0:none' },
        priorOutputs: [],
        tasks: [
          {
            id: 'request-0-owner',
            signer: { id: 'owner', kind: 'ecdsa' },
            role: 'owner',
            chain,
            invocationKind: 'ecdsa-sign-typed-data',
            payload: { source: 'plan-payload', payloadId },
            contribution: {
              kind: 'ecdsa',
              ownerId: 'owner/a',
              encoding: 'raw-signer',
            },
          },
        ],
        schedule: [
          {
            id: 'request-0-prompt',
            execution: 'parallel',
            taskIds: ['request-0-owner'],
          },
        ],
        artifacts: [
          {
            id: 'request-0',
            usage: 'intent-origin',
            input: { kind: 'task-results', taskIds: ['request-0-owner'] },
            validatorCodec: codec,
            erc7739: { kind: 'none' },
            accountEnvelope: { kind: 'nexus', validator },
            erc6492: { kind: 'none' },
          },
        ],
      },
      {
        id: 'request-1',
        checkpoint: { kind: 'none', id: 'request-1:none' },
        priorOutputs: [
          { stageId: 'request-0', outputId: 'request-0', selection: 'whole' },
        ],
        tasks: [],
        schedule: [],
        artifacts: [
          {
            id: 'request-1',
            usage: 'intent-destination',
            input: {
              kind: 'reuse-artifact',
              stageId: 'request-0',
              artifactId: 'request-0',
              selection: 'whole',
            },
            validatorCodec: { kind: 'none' },
            erc7739: { kind: 'none' },
            accountEnvelope: { kind: 'none' },
            erc6492: { kind: 'none' },
          },
        ],
      },
    ],
  }
}

describe('intent signing plans', () => {
  test('assembles ERC-7739 and structured reuse routes explicitly', () => {
    const signingContext = context()
    const baseArtifact = createIntentSigningPlan(ownerPlanInput()).stages[0]
      .artifacts[0]
    expect(
      assembleIntentValidatorArtifact({
        artifact: {
          ...baseArtifact,
          erc7739: { kind: 'wrap-typed-data', typedData: typedData(1) },
          accountEnvelope: { kind: 'none' },
        },
        context: signingContext,
        validatorContribution: rawSignature,
      }),
    ).not.toBe(rawSignature)
    expect(() =>
      assembleIntentValidatorArtifact({
        artifact: {
          ...baseArtifact,
          erc6492: {
            kind: 'wrap-deployless',
            factory: validator,
            factoryData: '0x',
          },
        },
        context: signingContext,
        validatorContribution: rawSignature,
      }),
    ).toThrow('forbidden')

    const reuse = {
      ...baseArtifact,
      id: 'reused',
      stageId: 'reuse',
      input: {
        kind: 'reuse-artifact' as const,
        stageId: 'origin',
        artifactId: 'dual',
        selection: 'pre-claim' as const,
      },
      validatorCodec: { kind: 'none' as const },
      accountEnvelope: { kind: 'none' as const },
    }
    const stageInput = {
      plan: createIntentSigningPlan(ownerPlanInput()),
      stagePlan: {
        id: 'reuse',
        checkpoint: { kind: 'none' as const, id: 'none' },
        priorOutputs: [],
        taskTemplates: [],
        schedule: [],
        artifacts: [reuse],
      },
      stage: { stageId: 'reuse', facts: [], tasks: [], schedule: [] },
      results: {},
      priorOutputs: {
        'origin:dual': {
          preClaimSig: '0x1234' as Hex,
          notarizedClaimSig: '0xabcd' as Hex,
        },
      },
    }
    expect(assembleIntentStage(stageInput, signingContext)).toEqual({
      reused: '0x1234',
    })
    expect(() =>
      assembleIntentStage({ ...stageInput, priorOutputs: {} }, signingContext),
    ).toThrow('unavailable')
    expect(() =>
      assembleIntentStage(
        {
          ...stageInput,
          stagePlan: {
            ...stageInput.stagePlan,
            artifacts: [
              {
                ...reuse,
                input: {
                  kind: 'session-claim-pair',
                  preClaimArtifactId: 'pre',
                  notarizedClaimArtifactId: 'notarized',
                },
              },
            ],
          },
        },
        signingContext,
      ),
    ).toThrow('is incomplete')
  })

  test('preserves dual-session reads and distinct notarized/pre-claim prompts', async () => {
    const originData = typedData(chain.id)
    const permissionId = `0x${'66'.repeat(32)}` as Hex
    const notarizedId = `0x${'77'.repeat(32)}` as Hex
    const preClaimId = hashTypedData(originData)
    // The destination and target legs authorise the payload the origin leg
    // already authorised, so both slots reuse its pre-claim half — reuse is
    // only ever legitimate where the payload and the authority are identical.
    const payload = { id: preClaimId, chain, typedData: originData }
    const intent: IntentSigningInput = {
      id: intentId,
      preparedSignatureMode: 'session-with-execution-verification',
      configuredTopology: topology,
      effectiveSelection: selection,
      requests: [
        {
          index: 0,
          purpose: 'originAuthorization',
          artifactId: 'request-0',
          payload: { ...payload, usage: 'intent-origin' },
          validationChain: payload.chain,
          shape: 'session-claims',
        },
        {
          index: 1,
          purpose: 'destinationAuthorization',
          artifactId: 'request-1',
          payload: { ...payload, usage: 'intent-destination' },
          validationChain: payload.chain,
          shape: 'hex',
          reuse: { artifactId: 'request-0', selection: 'pre-claim' },
        },
        {
          index: 2,
          purpose: 'targetExecutionAuthorization',
          artifactId: 'request-2',
          payload: { ...payload, usage: 'intent-target' },
          validationChain: payload.chain,
          shape: 'hex',
          reuse: { artifactId: 'request-0', selection: 'pre-claim' },
        },
      ],
      artifacts: [
        {
          id: 'request-0',
          usage: 'intent-origin',
          payloadId: preClaimId,
          cardinality: 'one',
          shape: 'session-claims',
        },
        {
          id: 'request-1',
          usage: 'intent-destination',
          payloadId: preClaimId,
          cardinality: 'one',
          shape: 'hex',
        },
        {
          id: 'request-2',
          usage: 'intent-target',
          payloadId: preClaimId,
          cardinality: 'one',
          shape: 'hex',
        },
      ],
    }
    const sessionCodec = (mode: 'notarized' | 'pre-claim') => ({
      kind: 'smart-session' as const,
      validator: { kind: 'validator' as const, address: validator },
      mode,
      permissionId,
    })
    const sessionStateCodec = {
      kind: 'smart-session-state' as const,
      factId: 'request-0-enabled',
      whenEnabled: sessionCodec('pre-claim'),
      whenDisabled: {
        kind: 'smart-session' as const,
        validator: { kind: 'validator' as const, address: validator },
        mode: 'enable-and-use' as const,
        permissionId,
        enableData: {
          userSignature: rawSignature,
          hashesAndChainIds: [{ chainId: 1n, sessionDigest: preClaimId }],
          sessionToEnableIndex: 0,
          session: {
            sessionValidator: validator,
            sessionValidatorInitData: '0x' as Hex,
            salt: `0x${'00'.repeat(32)}` as Hex,
            erc7739Policies: {
              allowedERC7739Content: [],
              erc1271Policies: [],
            },
            actions: [],
            claimPolicies: [],
          },
        },
      },
    }
    const planInput: IntentSigningPlanCreationInput = {
      intent,
      payloads: {
        [notarizedId]: { kind: 'message', message: { raw: notarizedId } },
        [preClaimId]: { kind: 'typed-data', typedData: originData },
      },
      stages: [
        {
          id: 'request-0',
          checkpoint: {
            kind: 'session-enabled',
            id: 'request-0-enabled',
            chain,
            account,
            permissionId,
          },
          priorOutputs: [],
          tasks: [
            {
              id: 'notarized',
              signer: { id: 'owner', kind: 'ecdsa' },
              role: 'session-notarized',
              chain,
              invocationKind: 'ecdsa-sign-message',
              payload: { source: 'plan-payload', payloadId: notarizedId },
              contribution: {
                kind: 'session',
                recoveryEncoding: 'ethereum',
              },
            },
            {
              id: 'pre-claim',
              signer: { id: 'owner', kind: 'ecdsa' },
              role: 'session-pre-claim',
              chain,
              invocationKind: 'ecdsa-sign-typed-data',
              payload: { source: 'plan-payload', payloadId: preClaimId },
              contribution: {
                kind: 'session',
                recoveryEncoding: 'ethereum',
              },
            },
          ],
          schedule: [
            {
              id: 'session-prompts',
              execution: 'serial',
              taskIds: ['notarized', 'pre-claim'],
            },
          ],
          artifacts: [
            {
              id: 'request-0:notarized',
              usage: 'intent-notarized-claim',
              input: { kind: 'task-results', taskIds: ['notarized'] },
              validatorCodec: sessionCodec('notarized'),
              erc7739: { kind: 'none' },
              accountEnvelope: { kind: 'nexus', validator },
              erc6492: { kind: 'none' },
            },
            {
              id: 'request-0:pre-claim',
              usage: 'intent-pre-claim',
              input: { kind: 'task-results', taskIds: ['pre-claim'] },
              validatorCodec: sessionStateCodec,
              erc7739: { kind: 'none' },
              accountEnvelope: { kind: 'none' },
              erc6492: { kind: 'none' },
            },
            {
              id: 'request-0',
              usage: 'intent-origin',
              input: {
                kind: 'session-claim-pair',
                preClaimArtifactId: 'request-0:pre-claim',
                notarizedClaimArtifactId: 'request-0:notarized',
              },
              validatorCodec: { kind: 'none' },
              erc7739: { kind: 'none' },
              accountEnvelope: { kind: 'none' },
              erc6492: { kind: 'none' },
            },
          ],
        },
        ...(['request-1', 'request-2'] as const).map((id) => ({
          id,
          checkpoint: {
            kind: 'session-enabled' as const,
            id: `${id}-enabled`,
            chain: destinationChain,
            account,
            permissionId,
          },
          priorOutputs: [
            {
              stageId: 'request-0',
              outputId: 'request-0',
              selection: 'pre-claim' as const,
            },
          ],
          tasks: [],
          schedule: [],
          artifacts: [
            {
              id,
              usage:
                id === 'request-2'
                  ? ('intent-target' as const)
                  : ('intent-destination' as const),
              input: {
                kind: 'reuse-artifact' as const,
                stageId: 'request-0',
                artifactId: 'request-0',
                selection: 'pre-claim' as const,
              },
              validatorCodec: { kind: 'none' as const },
              erc7739: { kind: 'none' as const },
              accountEnvelope: { kind: 'none' as const },
              erc6492: { kind: 'none' as const },
            },
          ],
        })),
      ],
    }
    const reads: string[] = []
    const invoke = vi.fn(
      async (_signer: SignerReference, _invocation: SignerInvocation) => ({
        kind: 'ecdsa-signature' as const,
        signature: rawSignature,
      }),
    )
    const transcript = await executeIntentSigning({
      planInput,
      context: context(invoke),
      checkpoints: {
        read: async (checkpoint) => {
          reads.push(checkpoint.id)
          return [{ kind: 'session-enabled', id: checkpoint.id, enabled: true }]
        },
      },
    })
    expect(reads).toEqual([
      'request-0-enabled',
      'request-1-enabled',
      'request-2-enabled',
    ])
    expect(invoke.mock.calls.map(([, invocation]) => invocation.kind)).toEqual([
      'ecdsa-sign-message',
      'ecdsa-sign-typed-data',
    ])
    expect(transcript.stages[1].outputs['request-1']).toBe(
      (transcript.stages[0].outputs['request-0'] as { preClaimSig: Hex })
        .preClaimSig,
    )
    expect(transcript.stages[2].outputs['request-2']).toBe(
      (transcript.stages[0].outputs['request-0'] as { preClaimSig: Hex })
        .preClaimSig,
    )
    const fresh = await executeIntentSigning({
      planInput,
      context: context(invoke),
      checkpoints: {
        read: async (checkpoint) => [
          {
            kind: 'session-enabled',
            id: checkpoint.id,
            enabled: checkpoint.id !== 'request-0-enabled',
          },
        ],
      },
    })
    expect(
      (fresh.stages[0].outputs['request-0'] as { preClaimSig: Hex })
        .preClaimSig,
    ).toMatch(/^0x01/)
  })

  test('rejects a plan whose artifact count contradicts prepared mode', () => {
    const input =
      ownerPlanInput() as DeepMutable<IntentSigningPlanCreationInput>
    input.intent.artifacts.length = 0
    expect(() => createIntentSigningPlan(input)).toThrow(
      'requires 1 signed artifacts, received 0',
    )
  })

  test('rejects inconsistent semantic intent routes before execution', () => {
    const duplicate = ownerPlanInput()
    expect(() =>
      createIntentSigningPlan({
        ...duplicate,
        intent: {
          ...duplicate.intent,
          artifacts: [
            ...duplicate.intent.artifacts,
            { ...duplicate.intent.artifacts[1] },
          ],
        },
      }),
    ).toThrow('duplicate ids')

    const missingRoute = ownerPlanInput()
    expect(() =>
      createIntentSigningPlan({
        ...missingRoute,
        stages: missingRoute.stages.map((stage) => ({
          ...stage,
          artifacts: stage.artifacts.filter(({ id }) => id !== 'request-1'),
        })),
      }),
    ).toThrow('Intent artifact request-1 has no assembly route')

    const missingRequirement = ownerPlanInput()
    expect(() =>
      createIntentSigningPlan({
        ...missingRequirement,
        intent: {
          ...missingRequirement.intent,
          requests: [
            missingRequirement.intent.requests[0],
            {
              ...missingRequirement.intent.requests[1],
              artifactId: 'unknown-request',
            },
          ],
        },
      }),
    ).toThrow('request 1 has no artifact requirement')

    const incompatibleReuse = ownerPlanInput()
    expect(() =>
      createIntentSigningPlan({
        ...incompatibleReuse,
        intent: {
          ...incompatibleReuse.intent,
          requests: [
            incompatibleReuse.intent.requests[0],
            {
              ...incompatibleReuse.intent.requests[1],
              reuse: {
                artifactId: 'request-0',
                selection: 'pre-claim' as const,
              },
            },
          ],
        },
      }),
    ).toThrow('request 1 reuse route is incompatible')

    // A destination leg that is signed in its own right, rather than reusing
    // the origin signature, is a valid plan.
    const signedDestination = ownerPlanInput()
    expect(() =>
      createIntentSigningPlan({
        ...signedDestination,
        intent: {
          ...signedDestination.intent,
          requests: [
            signedDestination.intent.requests[0],
            withoutReuse(signedDestination.intent.requests[1]),
          ],
        },
        stages: signedDestination.stages.map((stage) => ({
          ...stage,
          artifacts: stage.artifacts.map((artifact) =>
            artifact.id === 'request-1'
              ? {
                  ...artifact,
                  input: { kind: 'task-results' as const, taskIds: [] },
                }
              : artifact,
          ),
        })),
      }),
    ).not.toThrow()

    // A slot that has to be signed cannot be satisfied by a reuse route.
    const reusedWithoutReuse = ownerPlanInput()
    expect(() =>
      createIntentSigningPlan({
        ...reusedWithoutReuse,
        intent: {
          ...reusedWithoutReuse.intent,
          requests: [
            reusedWithoutReuse.intent.requests[0],
            withoutReuse(reusedWithoutReuse.intent.requests[1]),
          ],
        },
      }),
    ).toThrow('request 1 signing route is incompatible')

    const incompatibleDestination = ownerPlanInput()
    const destinationRequest = withoutReuse(
      incompatibleDestination.intent.requests[1],
    )
    expect(() =>
      createIntentSigningPlan({
        ...incompatibleDestination,
        intent: {
          ...incompatibleDestination.intent,
          requests: [
            incompatibleDestination.intent.requests[0],
            {
              ...destinationRequest,
              payload: {
                ...destinationRequest.payload,
                id: `0x${'12'.repeat(32)}`,
              },
            },
          ],
        },
        stages: incompatibleDestination.stages.map((stage) => ({
          ...stage,
          artifacts: stage.artifacts.map((artifact) =>
            artifact.id === 'request-1'
              ? {
                  ...artifact,
                  input: { kind: 'task-results' as const, taskIds: [] },
                }
              : artifact,
          ),
        })),
      }),
    ).toThrow('request 1 signing route is incompatible')

    // A target execution authorisation is no longer a distinct field with its
    // own cardinality rule: it is one more slot, held to the same route rules.
    const missingTargetRoute = ownerPlanInput()
    const targetPayload = missingTargetRoute.intent.requests[0].payload
    expect(() =>
      createIntentSigningPlan({
        ...missingTargetRoute,
        intent: {
          ...missingTargetRoute.intent,
          requests: [
            ...missingTargetRoute.intent.requests,
            {
              index: 2,
              purpose: 'targetExecutionAuthorization',
              artifactId: 'request-2',
              payload: { ...targetPayload, usage: 'intent-target' },
              validationChain: targetPayload.chain,
              shape: 'hex',
            },
          ],
          artifacts: [
            ...missingTargetRoute.intent.artifacts,
            {
              id: 'request-2',
              usage: 'intent-target',
              payloadId: targetPayload.id,
              cardinality: 'one',
              shape: 'hex',
            },
          ],
        },
      }),
    ).toThrow('Intent artifact request-2 has no assembly route')

    const wrongShape =
      ownerPlanInput() as DeepMutable<IntentSigningPlanCreationInput>
    wrongShape.intent.artifacts[0].shape = 'session-claims'
    expect(() => createIntentSigningPlan(wrongShape)).toThrow(
      'requires hex artifacts',
    )
  })
})
