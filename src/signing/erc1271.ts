import {
  encodePacked,
  type Hex,
  hashMessage,
  hashTypedData,
  pad,
  type SignableMessage,
  type TypedDataDefinition,
  zeroHash,
} from 'viem'
import type { AccountRuntime } from '../accounts/adapter'
import { wrapKernelMessageHash } from '../accounts/kernel-signing'
import { getPermissionId } from '../modules/validators/smart-sessions/digest'
import { getSmartSessionEmissaryAddress } from '../modules/validators/smart-sessions/module'
import type { Session } from '../modules/validators/smart-sessions/types'
import {
  createAccountSigningContext,
  getAccountSignatureRoute,
  getSessionSignerCodec,
  type SigningDependencies,
  sessionOwnerSelection,
} from './context'
import { resolveAccountValidatorSignableHash } from './hash'
import { signAccountMessage } from './message'
import { createValidatorSigningTasks, signingTopology } from './plan'
import {
  resolveAccountTypedDataSigning,
  signAccountTypedData,
} from './typed-data'
import type { OwnerSignerSelection } from './types'

type Content =
  | { readonly message: SignableMessage }
  | { readonly typedData: TypedDataDefinition }

export type Erc1271Signer =
  | OwnerSignerSelection
  | { readonly kind: 'smart-session'; readonly session: Session }

export function signErc1271(
  dependencies: SigningDependencies,
  runtime: AccountRuntime,
  content: Content,
  signer?: Erc1271Signer,
) {
  const { chain } = runtime.construction
  const session = signer?.kind === 'smart-session' ? signer.session : undefined
  const selection =
    signer?.kind === 'smart-session'
      ? sessionOwnerSelection(signer.session)
      : signer
  const context = createAccountSigningContext({
    runtime,
    purpose: 'erc1271',
    signerInvoker: dependencies.signerInvoker(selection?.validator),
    ...(selection ? { selection } : {}),
  })
  const topology = signingTopology(context.validator, selection?.signerIds)
  const signers = {
    validator: context.validator,
    signerReferences: context.signerReferences,
    ...(selection ? { selectedSignerIds: selection.signerIds } : {}),
  }
  const { checkpoints } = dependencies
  if ('typedData' in content && !session) {
    const { typedData } = content
    const route = resolveAccountTypedDataSigning({ typedData, chain, context })
    return signAccountTypedData({
      context,
      checkpoints,
      planInput: {
        typedData,
        chain,
        ...topology,
        signingMaterial: route.material,
        tasks: createValidatorSigningTasks({
          ...signers,
          taskPrefix: 'typed-data',
          ecdsaInvocation: route.ecdsaInvocation,
          webauthnInvocation: route.webauthnInvocation,
        }),
        route: getAccountSignatureRoute(
          runtime,
          context,
          route.erc7739,
          route.payloadKind,
        ),
      },
    })
  }
  const digest =
    'message' in content
      ? hashMessage(content.message)
      : hashTypedData(content.typedData)
  const route = getAccountSignatureRoute(runtime, context)
  const kernel = runtime.construction.account.kind === 'kernel'
  const raw = session
    ? sessionDigest(
        session,
        context.account.address,
        kernel
          ? wrapKernelMessageHash(digest, context.account.address)
          : digest,
      )
    : resolveAccountValidatorSignableHash({ hash: digest, chain, context })
  const validator = getSmartSessionEmissaryAddress(
    runtime.construction.sessions.environment,
  )
  const envelope = route.accountEnvelope
  return signAccountMessage({
    context,
    checkpoints,
    planInput: {
      message: 'message' in content ? content.message : { raw: digest },
      signingMaterial: { kind: 'message', message: { raw } },
      chain,
      ...topology,
      tasks: createValidatorSigningTasks({
        ...signers,
        taskPrefix: 'message',
        ecdsaInvocation: 'ecdsa-sign-message',
        webauthnInvocation: 'webauthn-sign-hash',
      }),
      route: session
        ? {
            ...route,
            validatorCodec: {
              kind: 'smart-session',
              validator: { kind: 'validator', address: validator },
              mode: 'erc1271',
              permissionId: getPermissionId(session),
              signerCodec: getSessionSignerCodec(context),
            },
            accountEnvelope:
              envelope.kind === 'none'
                ? envelope
                : envelope.kind === 'kernel'
                  ? { ...envelope, validator, isRoot: false }
                  : { ...envelope, validator },
          }
        : route,
    },
  })
}

function sessionDigest(session: Session, account: Hex, digest: Hex) {
  const allowed = session.erc7739Policies.allowedERC7739Content
  if (!allowed.length)
    throw new Error('This Smart Session has signing disabled')
  if (
    !allowed.some(
      ({ appDomainSeparator, contentNames }) =>
        appDomainSeparator === zeroHash && contentNames.includes(''),
    )
  ) {
    throw new Error(
      'Scoped Smart Session signing requires safe ERC-7739 emission, which is not available in this SDK',
    )
  }
  return hashMessage({
    raw: encodePacked(
      ['bytes32', 'bytes32'],
      [pad(account, { size: 32 }), digest],
    ),
  })
}
