import { concat, type Hex, hashTypedData, type TypedDataDefinition } from 'viem'
import { describe, expect, test, vi } from 'vitest'
import type {
  AccountAdapter,
  AccountSignatureEnvelopeInput,
} from '../accounts/adapter'
import { K1_DEFAULT_VALIDATOR_ADDRESS } from '../accounts/adapters/startale'
import { EoaSigningNotSupportedError } from '../accounts/error'
import { wrapKernelMessageHash } from '../accounts/kernel-signing'
import type { AccountDefinition } from '../accounts/types'
import { getQuorumSignableHash } from '../modules/validators/quorum'
import type { SigningContext } from './context'
import {
  type AuthorizationListPlanInput,
  createAuthorizationListPlan,
  createNexusEip7702InitPlan,
  createNexusEip7702InitTypedData,
  signAuthorizationList,
  signNexusEip7702Init,
} from './eip7702'
import { assembleMessageStage, signAccountMessage } from './message'
import {
  createSessionEnableSigningPlan,
  signSessionEnablement,
} from './session-enable'
import {
  resolveAccountTypedDataSigning,
  signAccountTypedData,
} from './typed-data'
import type {
  PayloadSigningTask,
  SignerInvocation,
  SignerInvocationPort,
  SignerReference,
  SigningCheckpointPort,
} from './types'
import { signUserOperationPayload } from './user-operation'

const chain = { kind: 'evm' as const, id: 1, caip2: 'eip155:1' as const }
const account = '0x1111111111111111111111111111111111111111' as const
const validator = '0x2222222222222222222222222222222222222222' as const
const factory = '0x3333333333333333333333333333333333333333' as const
const rawSignature = `0x${'44'.repeat(64)}00` as Hex
const typedData: TypedDataDefinition = {
  domain: {
    name: 'Test',
    version: '1',
    chainId: 1,
    verifyingContract: account,
  },
  types: { Test: [{ name: 'value', type: 'uint256' }] },
  primaryType: 'Test',
  message: { value: 1n },
}
const topology = {
  configuredTopology: {
    rootValidatorId: 'owner',
    validators: [{ id: 'owner', ownerIds: ['owner/a'], threshold: 1 }],
    threshold: 1,
  },
  effectiveSelection: {
    validatorIds: ['owner'],
    signerIds: ['owner'],
    threshold: 1,
  },
}
const task = (
  invocationKind: PayloadSigningTask['invocationKind'],
): PayloadSigningTask => ({
  id: 'owner-task',
  signer: { id: 'owner', kind: 'ecdsa' },
  role: 'owner',
  invocationKind,
  contribution: {
    kind: 'ecdsa',
    ownerId: 'owner/a',
    encoding: 'raw-signer',
  },
})
const codec = {
  kind: 'ordered-threshold' as const,
  validator: { kind: 'validator' as const, address: validator },
  ownerOrder: ['owner/a'],
  threshold: 1,
  recoveryEncoding: 'validator-offset-4' as const,
}

const nexusDefinition: AccountDefinition = {
  kind: 'nexus',
  version: { source: 'explicit', value: '1.2.0' },
  salt: { source: 'explicit', value: '0x' },
}

const kernelDefinition: AccountDefinition = {
  kind: 'kernel',
  version: { source: 'explicit', value: '3.3' },
  salt: { source: 'explicit', value: '0x' },
}

const startaleDefinition: AccountDefinition = {
  kind: 'startale',
  version: { source: 'default', profile: 'startale-current-version' },
  salt: { source: 'explicit', value: '0x' },
}

function signerInvoker(): SignerInvocationPort {
  return {
    has: () => true,
    invoke: async () => ({ kind: 'ecdsa-signature', signature: rawSignature }),
  }
}

function signingContext(): SigningContext {
  const adapter = {
    encodeSignatureEnvelope: ({
      validatorContribution,
    }: AccountSignatureEnvelopeInput) =>
      concat(['0xaa', validatorContribution]),
  } as unknown as AccountAdapter
  return {
    account: {
      definition: nexusDefinition,
      address: account,
    },
    accountAdapter: adapter,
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
      id: 'owner',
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
        purpose: 'erc1271',
      },
      payloadKinds: ['message', 'typed-data', 'intent', 'user-operation'],
      signatureModes: ['owner'],
      signerTopology: 'single',
      supportsOriginReuse: true,
      supportsEip712: true,
      recoveryEncoding: 'validator-offset-4',
      contributionCodec: codec,
    },
    effectiveSigners: topology.effectiveSelection,
    signerReferences: { owner: { id: 'owner', kind: 'ecdsa' } },
    signerInvoker: signerInvoker(),
  }
}

const noReads: SigningCheckpointPort = {
  read: async () => [],
}

describe('direct rewritten signing pipelines', () => {
  test('builds the Nexus EIP-7702 initialization payload', () => {
    expect(
      createNexusEip7702InitTypedData({
        contract: account,
        initData: '0x1234',
      }),
    ).toMatchObject({
      domain: { name: 'Nexus', version: '1.2.0' },
      primaryType: 'Initialize',
      message: { nexus: account, chainIds: [0n], initData: '0x1234' },
    })
  })
  test('assembles message signatures in validator, account, ERC-6492 order', async () => {
    const context = signingContext()
    const result = await signAccountMessage({
      context,
      checkpoints: {
        read: async (checkpoint) => [
          { kind: 'account-deployed', id: checkpoint.id, deployed: false },
        ],
      },
      planInput: {
        message: 'hello',
        chain,
        ...topology,
        tasks: [task('ecdsa-sign-message')],
        checkpoint: {
          kind: 'account-deployment',
          id: 'deployment',
          chain,
          account,
        },
        route: {
          validatorCodec: codec,
          erc7739: { kind: 'none' },
          accountEnvelope: { kind: 'nexus', validator },
          erc6492: {
            kind: 'wrap-deployless',
            factory,
            factoryData: '0x1234',
          },
        },
      },
    })
    expect(result.signature.endsWith('6492'.repeat(16))).toBe(true)
    expect(result.transcript.stages[0].stage.tasks[0].invocation.kind).toBe(
      'ecdsa-sign-message',
    )
  })

  test('supports deployed and unenveloped message routes explicitly', async () => {
    const context = signingContext()
    const direct = await signAccountMessage({
      context,
      checkpoints: noReads,
      planInput: {
        message: 'hello',
        chain,
        ...topology,
        tasks: [task('ecdsa-sign-message')],
        route: {
          validatorCodec: codec,
          erc7739: { kind: 'none' },
          accountEnvelope: { kind: 'none' },
          erc6492: { kind: 'none' },
        },
      },
    })
    expect(direct.signature).toBe(`0x${'44'.repeat(64)}1f`)

    const deployed = await signAccountMessage({
      context,
      checkpoints: {
        read: async (checkpoint) => [
          { kind: 'account-deployed', id: checkpoint.id, deployed: true },
        ],
      },
      planInput: {
        message: 'hello',
        chain,
        ...topology,
        tasks: [task('ecdsa-sign-message')],
        checkpoint: {
          kind: 'account-deployment',
          id: 'deployed',
          chain,
          account,
        },
        route: {
          validatorCodec: codec,
          erc7739: { kind: 'none' },
          accountEnvelope: { kind: 'nexus', validator },
          erc6492: { kind: 'wrap-deployless', factory, factoryData: '0x' },
        },
      },
    })
    expect(deployed.signature.startsWith('0xaa')).toBe(true)
    expect(deployed.signature.endsWith('6492'.repeat(16))).toBe(false)
  })

  test('applies ERC-7739 before the account envelope for typed data', async () => {
    const context = signingContext()
    const result = await signAccountTypedData({
      context,
      checkpoints: noReads,
      planInput: {
        typedData,
        signingMaterial: {
          kind: 'message',
          message: { raw: hashTypedData(typedData) },
        },
        chain,
        ...topology,
        tasks: [task('ecdsa-sign-message')],
        route: {
          validatorCodec: codec,
          erc7739: { kind: 'wrap-typed-data', typedData },
          accountEnvelope: { kind: 'nexus', validator },
          erc6492: { kind: 'none' },
        },
      },
    })
    expect(result.signature.startsWith('0xaa')).toBe(true)
    expect(result.signature).not.toContain(rawSignature.slice(2))
  })

  test('resolves account-specific typed-data signing routes', () => {
    const context = signingContext()
    expect(
      resolveAccountTypedDataSigning({ typedData, chain, context }),
    ).toMatchObject({
      material: { kind: 'typed-data', typedData },
      payloadKind: 'typed-data',
      ecdsaInvocation: 'ecdsa-sign-typed-data',
      webauthnInvocation: 'webauthn-sign-typed-data',
      erc7739: { kind: 'none' },
    })

    const payload = hashTypedData(typedData)
    expect(
      resolveAccountTypedDataSigning({
        typedData,
        chain,
        context: {
          ...context,
          account: { definition: kernelDefinition, address: account },
        },
      }),
    ).toMatchObject({
      material: {
        kind: 'message',
        message: { raw: wrapKernelMessageHash(payload, account) },
      },
      payloadKind: 'message',
      ecdsaInvocation: 'ecdsa-sign-message',
      webauthnInvocation: 'webauthn-sign-hash',
      erc7739: { kind: 'none' },
    })

    const messageOnly = resolveAccountTypedDataSigning({
      typedData,
      chain,
      context: {
        ...context,
        validatorCapabilities: {
          ...context.validatorCapabilities,
          supportsEip712: false,
        },
      },
    })
    expect(messageOnly).toMatchObject({
      material: { kind: 'message', message: { raw: payload } },
      payloadKind: 'message',
      erc7739: { kind: 'none' },
    })

    const startaleK1Context = (version: '1.0.0' | '1.0.1'): SigningContext => ({
      ...context,
      account: { definition: startaleDefinition, address: account },
      accountCapabilities: {
        ...context.accountCapabilities,
        signatureEnvelope: {
          kind: 'startale',
          validator: K1_DEFAULT_VALIDATOR_ADDRESS,
          version,
        },
      },
      validatorCapabilities: {
        ...context.validatorCapabilities,
        compatibilityKey: {
          ...context.validatorCapabilities.compatibilityKey,
          moduleAddress: K1_DEFAULT_VALIDATOR_ADDRESS,
        },
      },
    })
    const startaleK1 = resolveAccountTypedDataSigning({
      typedData,
      chain,
      context: startaleK1Context('1.0.1'),
    })
    expect(startaleK1).toMatchObject({
      material: { kind: 'message' },
      payloadKind: 'message',
      ecdsaInvocation: 'ecdsa-sign-message',
      webauthnInvocation: 'webauthn-sign-hash',
      erc7739: { kind: 'wrap-typed-data', typedData },
    })
    expect(startaleK1.material).not.toEqual(messageOnly.material)
    // The ERC-7739 verifier domain carries the deployed version, so 1.0.0
    // signs a different hash than 1.0.1.
    expect(
      resolveAccountTypedDataSigning({
        typedData,
        chain,
        context: startaleK1Context('1.0.0'),
      }).material,
    ).not.toEqual(startaleK1.material)

    expect(
      resolveAccountTypedDataSigning({
        typedData,
        chain,
        context: {
          ...context,
          account: { definition: startaleDefinition, address: account },
        },
      }).payloadKind,
    ).toBe('typed-data')

    if (context.validator.kind === 'multi-factor') {
      throw new Error('Expected atomic validator')
    }
    const quorum = resolveAccountTypedDataSigning({
      typedData,
      chain,
      context: {
        ...context,
        validator: {
          ...context.validator,
          kind: 'quorum',
          thresholdWeight: 1n,
        },
        validatorCapabilities: {
          ...context.validatorCapabilities,
          compatibilityKey: {
            ...context.validatorCapabilities.compatibilityKey,
            validatorKind: 'quorum',
          },
        },
      },
    })
    expect(quorum).toMatchObject({
      material: { kind: 'message' },
      payloadKind: 'message',
      ecdsaInvocation: 'ecdsa-sign-message',
    })

    const kernelQuorumContext: SigningContext = {
      ...context,
      account: { definition: kernelDefinition, address: account },
      validator: {
        ...context.validator,
        kind: 'quorum',
        thresholdWeight: 1n,
      },
      validatorCapabilities: {
        ...context.validatorCapabilities,
        compatibilityKey: {
          ...context.validatorCapabilities.compatibilityKey,
          validatorKind: 'quorum',
        },
      },
    }
    const kernelQuorum = resolveAccountTypedDataSigning({
      typedData,
      chain,
      context: kernelQuorumContext,
    })
    const expectedKernelQuorumHash = getQuorumSignableHash({
      validator,
      chainId: chain.id,
      account,
      hash: wrapKernelMessageHash(payload, account),
    })
    expect(kernelQuorum.material).toEqual({
      kind: 'message',
      message: { raw: expectedKernelQuorumHash },
    })
    expect(kernelQuorum.material).not.toEqual({
      kind: 'message',
      message: {
        raw: wrapKernelMessageHash(
          getQuorumSignableHash({
            validator,
            chainId: chain.id,
            account,
            hash: payload,
          }),
          account,
        ),
      },
    })
  })

  test('refuses a multi-chain payload where the chain is bound into the hash', () => {
    // `MultiChainOps` can be one signature over legs on several chains, and a
    // quorum validator hashes `chain.id` into what the signer signs. Signing it
    // against the leg being resolved yields a signature that validates there
    // and fails on the rest — on chain, after the user has approved.
    const context = signingContext()
    if (context.validator.kind === 'multi-factor') {
      throw new Error('Expected atomic validator')
    }
    const quorumContext: SigningContext = {
      ...context,
      validator: { ...context.validator, kind: 'quorum', thresholdWeight: 1n },
      validatorCapabilities: {
        ...context.validatorCapabilities,
        compatibilityKey: {
          ...context.validatorCapabilities.compatibilityKey,
          validatorKind: 'quorum',
        },
      },
    }

    expect(() =>
      resolveAccountTypedDataSigning({
        typedData,
        chain,
        context: quorumContext,
        spansMultipleChains: true,
      }),
    ).toThrow(/quorum validator/u)

    // The same payload is fine wherever nothing chain-specific wraps it.
    expect(
      resolveAccountTypedDataSigning({
        typedData,
        chain,
        context,
        spansMultipleChains: true,
      }),
    ).toBeDefined()

    // And so are same-chain legs under quorum: a chainless domain does not mean
    // the leaves span chains, and one chain-bound hash covers all of them.
    expect(
      resolveAccountTypedDataSigning({
        typedData,
        chain,
        context: quorumContext,
        spansMultipleChains: false,
      }),
    ).toMatchObject({ payloadKind: 'message' })

    // And a per-leg payload still signs under quorum.
    expect(
      resolveAccountTypedDataSigning({
        typedData,
        chain,
        context: quorumContext,
      }),
    ).toMatchObject({ payloadKind: 'message' })
  })

  test('supports direct typed-data and deployless typed-data routes', async () => {
    const context = signingContext()
    const direct = await signAccountTypedData({
      context,
      checkpoints: noReads,
      planInput: {
        typedData,
        chain,
        ...topology,
        tasks: [task('ecdsa-sign-typed-data')],
        route: {
          validatorCodec: codec,
          erc7739: { kind: 'none' },
          accountEnvelope: { kind: 'none' },
          erc6492: { kind: 'none' },
        },
      },
    })
    expect(direct.signature).toBe(`0x${'44'.repeat(64)}1f`)

    const deployless = await signAccountTypedData({
      context,
      checkpoints: {
        read: async (checkpoint) => [
          { kind: 'account-deployed', id: checkpoint.id, deployed: false },
        ],
      },
      planInput: {
        typedData,
        chain,
        ...topology,
        tasks: [task('ecdsa-sign-typed-data')],
        checkpoint: {
          kind: 'account-deployment',
          id: 'typed-deployment',
          chain,
          account,
        },
        route: {
          validatorCodec: codec,
          erc7739: { kind: 'none' },
          accountEnvelope: { kind: 'nexus', validator },
          erc6492: { kind: 'wrap-deployless', factory, factoryData: '0x1234' },
        },
      },
    })
    expect(deployless.signature.endsWith('6492'.repeat(16))).toBe(true)
    const deployed = await signAccountTypedData({
      context,
      checkpoints: {
        read: async (checkpoint) => [
          { kind: 'account-deployed', id: checkpoint.id, deployed: true },
        ],
      },
      planInput: {
        typedData,
        chain,
        ...topology,
        tasks: [task('ecdsa-sign-typed-data')],
        checkpoint: {
          kind: 'account-deployment',
          id: 'typed-deployed',
          chain,
          account,
        },
        route: {
          validatorCodec: codec,
          erc7739: { kind: 'none' },
          accountEnvelope: { kind: 'nexus', validator },
          erc6492: { kind: 'wrap-deployless', factory, factoryData: '0x1234' },
        },
      },
    })
    expect(deployed.signature.endsWith('6492'.repeat(16))).toBe(false)
  })

  test('rejects ERC-7739 on the message path', async () => {
    await expect(
      signAccountMessage({
        context: signingContext(),
        checkpoints: noReads,
        planInput: {
          message: 'hello',
          chain,
          ...topology,
          tasks: [task('ecdsa-sign-message')],
          route: {
            validatorCodec: codec,
            erc7739: { kind: 'wrap-typed-data', typedData },
            accountEnvelope: { kind: 'none' },
            erc6492: { kind: 'none' },
          },
        },
      }),
    ).rejects.toMatchObject({
      message: 'ERC-7739 is not a message-signing operation',
      context: {
        failureStage: 'plan',
        artifactId: 'message-signature',
      },
    })
  })

  test('guards message assembly against artifacts the plan cannot produce', () => {
    // Plan validation rejects both shapes upstream, so the stage is synthesized
    // here to pin the assembler's own invariants.
    const assemblyInput = (artifacts: unknown[]) =>
      ({ stagePlan: { artifacts } }) as unknown as Parameters<
        typeof assembleMessageStage
      >[0]
    expect(() =>
      assembleMessageStage(assemblyInput([]), signingContext()),
    ).toThrow('Message plan has no artifact')
    expect(() =>
      assembleMessageStage(
        assemblyInput([
          { id: 'message-signature', erc7739: { kind: 'wrap-typed-data' } },
        ]),
        signingContext(),
      ),
    ).toThrow('ERC-7739 is not a message-signing operation')
  })

  test('attributes artifact assembly failures to their exact step', async () => {
    const cause = new Error('account codec failed')
    await expect(
      signAccountMessage({
        context: {
          ...signingContext(),
          accountAdapter: {
            encodeSignatureEnvelope: () => {
              throw cause
            },
          } as unknown as AccountAdapter,
        },
        checkpoints: noReads,
        planInput: {
          message: 'hello',
          chain,
          ...topology,
          tasks: [task('ecdsa-sign-message')],
          route: {
            validatorCodec: codec,
            erc7739: { kind: 'none' },
            accountEnvelope: { kind: 'nexus', validator },
            erc6492: { kind: 'none' },
          },
        },
      }),
    ).rejects.toMatchObject({
      cause,
      context: {
        failureStage: 'account-envelope',
        artifactId: 'message-signature',
        usage: 'erc1271',
      },
    })
  })

  test('preserves Kernel message material and the canonical EOA error', async () => {
    const context = signingContext()
    const wrapped = `0x${'aa'.repeat(32)}` as Hex
    const invoked = vi.fn(
      async (_signer: SignerReference, _invocation: SignerInvocation) => ({
        kind: 'ecdsa-signature' as const,
        signature: rawSignature,
      }),
    )
    await signAccountMessage({
      context: {
        ...context,
        signerInvoker: { has: () => true, invoke: invoked },
      },
      checkpoints: noReads,
      planInput: {
        message: 'hello',
        signingMaterial: { kind: 'message', message: { raw: wrapped } },
        chain,
        ...topology,
        tasks: [task('ecdsa-sign-message')],
        route: {
          validatorCodec: codec,
          erc7739: { kind: 'none' },
          accountEnvelope: { kind: 'none' },
          erc6492: { kind: 'none' },
        },
      },
    })
    expect(invoked.mock.calls[0][1]).toMatchObject({
      message: { raw: wrapped },
    })
    await expect(
      signAccountMessage({
        context: {
          ...context,
          account: { definition: { kind: 'eoa' }, address: account },
        },
        checkpoints: noReads,
        planInput: {
          message: 'hello',
          chain,
          ...topology,
          tasks: [task('ecdsa-sign-message')],
          route: {
            validatorCodec: codec,
            erc7739: { kind: 'none' },
            accountEnvelope: { kind: 'none' },
            erc6492: { kind: 'none' },
          },
        },
      }),
    ).rejects.toBeInstanceOf(EoaSigningNotSupportedError)
    await expect(
      signAccountTypedData({
        context: {
          ...context,
          account: { definition: { kind: 'eoa' }, address: account },
        },
        checkpoints: noReads,
        planInput: {
          typedData,
          chain,
          ...topology,
          tasks: [task('ecdsa-sign-typed-data')],
          route: {
            validatorCodec: codec,
            erc7739: { kind: 'none' },
            accountEnvelope: { kind: 'none' },
            erc6492: { kind: 'none' },
          },
        },
      }),
    ).rejects.toBeInstanceOf(EoaSigningNotSupportedError)
  })

  test('keeps UserOperation and session-enablement outputs unenveloped', async () => {
    const userOperation = await signUserOperationPayload({
      signerInvoker: signerInvoker(),
      checkpoints: noReads,
      planInput: {
        hash: `0x${'55'.repeat(32)}`,
        chain,
        ...topology,
        tasks: [task('ecdsa-sign-message')],
        validatorCodec: { ...codec, recoveryEncoding: 'ethereum' },
      },
    })
    expect(userOperation.signature).toBe(`0x${'44'.repeat(64)}1b`)

    const enablement = await signSessionEnablement({
      context: { ...signingContext(), signerInvoker: signerInvoker() },
      checkpoints: noReads,
      planInput: {
        typedData,
        chain,
        ...topology,
        tasks: [task('ecdsa-sign-typed-data')],
        validatorCodec: codec,
        route: {
          erc7739: { kind: 'none' },
          accountEnvelope: { kind: 'none' },
          erc6492: { kind: 'none' },
        },
      },
    })
    expect(enablement.signature).toBe(`0x${'44'.repeat(64)}1f`)

    const factor = {
      id: 'factor',
      publicId: 1,
      validator,
      codec,
    }
    const nested = await signUserOperationPayload({
      signerInvoker: signerInvoker(),
      checkpoints: noReads,
      planInput: {
        hash: `0x${'55'.repeat(32)}`,
        chain,
        ...topology,
        tasks: [
          {
            ...task('ecdsa-sign-message'),
            contribution: {
              kind: 'ecdsa',
              ownerId: 'owner/a',
              encoding: 'raw-signer',
              factorId: factor.id,
            },
          },
        ],
        validatorCodec: {
          kind: 'nested-threshold',
          validator: codec.validator,
          factorOrder: ['factor'],
          threshold: 1,
        },
        validatorFactors: [factor],
      },
    })
    expect(nested.signature).toContain('44'.repeat(64))
    expect(
      createSessionEnableSigningPlan({
        typedData,
        chain,
        ...topology,
        tasks: [task('ecdsa-sign-typed-data')],
        validatorCodec: {
          kind: 'nested-threshold',
          validator: codec.validator,
          factorOrder: ['factor'],
          threshold: 1,
        },
        validatorFactors: [factor],
        route: {
          erc7739: { kind: 'none' },
          accountEnvelope: { kind: 'none' },
          erc6492: { kind: 'none' },
        },
      }).stages[0].artifacts[0].validatorFactors,
    ).toEqual([factor])
  })

  test('signs Nexus init and ordered EIP-7702 authorizations as structured data', async () => {
    expect(
      createNexusEip7702InitPlan({
        typedData,
        signer: { id: 'owner', kind: 'ecdsa' },
      }).kind,
    ).toBe('nexus-eip7702-init')
    const init = await signNexusEip7702Init({
      planInput: {
        typedData,
        signer: { id: 'owner', kind: 'ecdsa' },
      },
      signerInvoker: signerInvoker(),
      checkpoints: noReads,
    })
    expect(init.signature).toBe(rawSignature)
    expect(init.transcript.stages[0]?.stage.tasks[0]?.chain).toBeUndefined()

    const authorization = {
      address: account,
      chainId: 1,
      nonce: 0,
      r: `0x${'66'.repeat(32)}` as Hex,
      s: `0x${'77'.repeat(32)}` as Hex,
      yParity: 0 as const,
    }
    const invoke = vi.fn(async () => ({
      kind: 'signed-authorization' as const,
      authorization,
    }))
    const planInput: AuthorizationListPlanInput = {
      account,
      contract: validator,
      chains: [
        chain,
        chain,
        {
          kind: 'non-evm' as const,
          namespace: 'solana',
          reference: 'devnet',
          caip2: 'solana:devnet' as const,
        },
      ],
      signer: { id: 'wallet', kind: 'wallet-authorization' as const },
      nonceByChain: { 1: 0 },
    }
    expect(createAuthorizationListPlan(planInput).plan.stages).toHaveLength(1)
    expect(() =>
      createAuthorizationListPlan({ ...planInput, nonceByChain: {} }),
    ).toThrow('nonce')
    const result = await signAuthorizationList({
      planInput,
      signerInvoker: {
        has: () => true,
        invoke: async () => invoke(),
      },
      checkpoints: {
        read: async (checkpoint) => [
          { kind: 'delegation-code', id: checkpoint.id, code: '0x' },
        ],
      },
    })
    expect(result.authorizations).toEqual([authorization])
    expect(invoke).toHaveBeenCalledTimes(1)
  })

  test('rejects direct signing results that are not ECDSA signatures', async () => {
    await expect(
      signNexusEip7702Init({
        planInput: { typedData, signer: { id: 'owner', kind: 'ecdsa' } },
        signerInvoker: {
          has: () => true,
          invoke: async () => ({
            kind: 'signed-authorization' as const,
            authorization: {
              address: account,
              chainId: 1,
              nonce: 0,
              r: `0x${'66'.repeat(32)}` as Hex,
              s: `0x${'77'.repeat(32)}` as Hex,
              yParity: 0 as const,
            },
          }),
        },
        checkpoints: noReads,
      }),
    ).rejects.toMatchObject({
      cause: {
        message: 'Direct signing task did not return an ECDSA signature',
      },
    })
  })

  test('collects only signed authorizations from the authorization list', async () => {
    const result = await signAuthorizationList({
      planInput: {
        account,
        contract: validator,
        chains: [chain],
        signer: { id: 'wallet', kind: 'wallet-authorization' },
        nonceByChain: { 1: 0 },
      },
      signerInvoker: signerInvoker(),
      checkpoints: {
        read: async (checkpoint) => [
          { kind: 'delegation-code', id: checkpoint.id, code: '0x' },
        ],
      },
    })
    expect(result.authorizations).toEqual([])
  })

  test('skips authorization tasks for chains already delegated', async () => {
    const invoke = vi.fn()
    const result = await signAuthorizationList({
      planInput: {
        account,
        contract: validator,
        chains: [chain],
        signer: { id: 'wallet', kind: 'wallet-authorization' },
        nonceByChain: { 1: 0 },
      },
      signerInvoker: { has: () => false, invoke },
      checkpoints: {
        read: async (checkpoint) => [
          {
            kind: 'delegation-code',
            id: checkpoint.id,
            code: `0xef0100${validator.slice(2)}`,
          },
        ],
      },
    })
    expect(result.authorizations).toEqual([])
    expect(invoke).not.toHaveBeenCalled()
  })
})
