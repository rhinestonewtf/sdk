import type { Hex, TypedDataDefinition } from 'viem'
import type { AccountRuntime } from '../accounts/adapter'
import { getSessionData } from '../modules/validators/smart-sessions/digest'
import { getSmartSessionEmissaryAddress } from '../modules/validators/smart-sessions/module'
import type {
  Session,
  SessionEnableData,
} from '../modules/validators/smart-sessions/types'
import type { ValidatorContributionCodec } from '../modules/validators/types'
import { assembleAccountSignature } from './assemble'
import {
  createAccountSigningContext,
  getAccountSignatureRoute,
  getSessionSignerCodec,
  type SigningContext,
  type SigningDependencies,
  sessionOwnerSelection,
} from './context'
import { executeSigningPlan } from './execute'
import {
  createSingleStageSigningPlan,
  createValidatorSigningTasks,
  signingTopology,
} from './plan'
import { resolveAccountTypedDataSigning } from './typed-data'

export interface ExecutionGrant {
  readonly session: Session
  readonly enableData?: SessionEnableData
}

export async function signExecutionDigest(
  dependencies: SigningDependencies,
  runtime: AccountRuntime,
  {
    digest,
    typedData,
  }: {
    readonly digest: Hex
    readonly typedData: TypedDataDefinition
  },
  grant?: ExecutionGrant,
): Promise<Hex> {
  const { chain } = runtime.construction
  const selection = grant && sessionOwnerSelection(grant.session)
  const context = createAccountSigningContext({
    runtime,
    purpose: 'intent',
    signerInvoker: dependencies.signerInvoker(selection?.validator),
    ...(selection ? { selection } : {}),
  })
  const session = grant && sessionRoute(context, runtime, grant, digest)
  const route =
    session ??
    resolveAccountTypedDataSigning({
      typedData,
      chain,
      context,
      validationHash: digest,
    })
  const plan = createSingleStageSigningPlan({
    kind: 'execution',
    payload: { kind: 'intent', id: digest },
    ...signingTopology(context.validator),
    chain,
    stageId: 'operation',
    execution:
      grant || context.validator.kind === 'multi-factor'
        ? 'serial'
        : 'parallel',
    tasks: createValidatorSigningTasks({
      validator: context.validator,
      signerReferences: context.signerReferences,
      taskPrefix: 'operation',
      ecdsaInvocation: route.ecdsaInvocation,
      webauthnInvocation: route.webauthnInvocation,
      ...(grant ? { role: 'session-execution' } : {}),
    }),
    artifacts: [
      {
        id: 'operation',
        usage: 'execution',
        ...getAccountSignatureRoute(
          runtime,
          context,
          route.erc7739,
          route.payloadKind,
        ),
        ...(session
          ? {
              validatorCodec: session.validatorCodec,
              accountEnvelope: { kind: 'none' as const },
            }
          : {}),
      },
    ],
  })
  const transcript = await executeSigningPlan({
    plan,
    payloads: { [digest]: route.material },
    signerInvoker: context.signerInvoker,
    checkpoints: dependencies.checkpoints,
    assembleStage: (stage) => assembleAccountSignature(stage, context),
  })
  return transcript.stages[0].outputs.operation
}

function sessionRoute(
  context: SigningContext,
  runtime: AccountRuntime,
  { session, enableData }: ExecutionGrant,
  digest: Hex,
) {
  const validatorCodec: ValidatorContributionCodec = {
    kind: 'smart-session',
    validator: {
      kind: 'validator',
      address: getSmartSessionEmissaryAddress(
        runtime.construction.sessions.environment,
      ),
    },
    mode: enableData ? 'enable-and-use' : 'use',
    permissionId: session.permissionId,
    signerCodec: getSessionSignerCodec(context),
    ...(enableData
      ? { enableData: { ...enableData, session: getSessionData(session) } }
      : {}),
  }
  return {
    material: { kind: 'message', message: { raw: digest } },
    payloadKind: 'message',
    ecdsaInvocation: 'ecdsa-sign-message',
    webauthnInvocation: 'webauthn-sign-hash',
    erc7739: { kind: 'none' },
    validatorCodec,
  } as const
}
