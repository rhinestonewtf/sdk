import { type Account, type Address, erc20Abi, type Hex } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { arbitrum, base as baseChain } from 'viem/chains'
import { describe, expect, test, vi } from 'vitest'
import { SETTLEMENT_CATALOG } from '../../test/utils/settlement-catalog'
import { toEvmChainReference } from '../chains/caip2'
import { ChainCatalog } from '../clients/orchestrator/chain-catalog'
import type { OrchestratorPort } from '../clients/orchestrator/port'
import type { RpcReadPort } from '../clients/rpc/port'
import { resolveAccountConfig, resolveSdkConfig } from '../config/resolve'
import type { AccountInvocationContext } from '../config/resolved'
import { K1_DEFAULT_VALIDATOR_ADDRESS } from '../modules/validators/k1'
import { getSessionDetails } from '../modules/validators/smart-sessions/authorization'
import { toSession } from '../modules/validators/smart-sessions/resolve'
import { createCoreComposition } from './compose'
import type { CoreDependencies } from './compose-types'

const chain = toEvmChainReference(1)
const owner = privateKeyToAccount(
  '0x0000000000000000000000000000000000000000000000000000000000000001',
)
const target = '0x0000000000000000000000000000000000000010' as const
const userOperationHash = `0x${'22'.repeat(32)}` as const

function catalogChain(name: string, testnet: boolean) {
  return { name, testnet, supportedTokens: 'all' as const }
}

function fixture() {
  const sdk = resolveSdkConfig({
    auth: { mode: 'apiKey' as const, apiKey: 'test' },
  })
  const account = resolveAccountConfig(sdk, {
    account: { type: 'nexus', version: '1.2.0' },
    owners: { type: 'ecdsa', accounts: [owner] },
  })
  const context: AccountInvocationContext<Record<string, never>> = {
    method: 'prepare-intent',
    sdk,
    account,
    compatibilityConfig: {},
  }
  const orchestrator: OrchestratorPort = {
    createQuote: vi.fn(),
    submitIntent: vi.fn(),
    getIntentStatus: vi.fn(),
    splitIntents: vi.fn(async () => ({ traceId: 'trace-split', intents: [] })),
    getPortfolio: vi.fn(async () => ({ tokens: [] })),
    getAppFeeBalances: vi.fn(async () => ({
      withdrawableUsd: 1,
      pendingUsd: 2,
    })),
    getChainCatalog: vi.fn(
      async () =>
        new ChainCatalog({
          1: { name: 'Ethereum', testnet: false, supportedTokens: 'all' },
        }),
    ),
  }
  const dependencies = {
    orchestrator,
    rpc: {
      forChain: () => ({
        getCode: vi.fn(async () => ({ code: undefined })),
        getTransactionCount: vi.fn(async () => 0n),
        readContract: async <TResult>() => 0n as unknown as TResult,
        multicall: async <TResults extends readonly unknown[]>() =>
          [] as unknown as TResults,
      }),
    },
    intentExecutions: { forChain: vi.fn() },
    bundler: {
      estimateGas: vi.fn(async () => ({
        callGasLimit: 100n,
        verificationGasLimit: 200n,
        preVerificationGas: 300n,
      })),
      getGasPrice: vi.fn(async () => ({
        maxFeePerGas: 10n,
        maxPriorityFeePerGas: 2n,
      })),
      send: vi.fn(async () => userOperationHash),
      getReceipt: vi.fn(async () => ({ success: true }) as never),
    },
    clock: {
      now: () => 0,
      sleep: vi.fn(async () => undefined),
      timeout: <T>(promise: Promise<T>) => promise,
    },
  } as const satisfies CoreDependencies
  return {
    context,
    dependencies,
    orchestrator,
    composition: createCoreComposition(sdk, dependencies),
  }
}

describe('internal core composition', () => {
  test('runs a UserOperation and project/account queries', async () => {
    const { composition, context } = fixture()
    const workflows = composition.createAccount(context).workflows
    const prepared = await workflows.prepareUserOperation(context, {
      chain,
      calls: [{ target, value: 0n, data: '0x' }],
    })
    const signed = await workflows.signUserOperation(context, prepared)
    await expect(
      workflows.submitUserOperation(context, signed),
    ).resolves.toMatchObject({ type: 'userop', hash: userOperationHash })
    await expect(composition.project.getAppFeeBalances()).resolves.toEqual({
      withdrawableUsd: 1,
      pendingUsd: 2,
    })
    await expect(workflows.getPortfolio(context)).resolves.toEqual({
      tokens: [],
    })
  })

  test('filters portfolio chains by network and EIP-155 namespace', async () => {
    const base = fixture()
    const portfolio = { tokens: [] }
    const getPortfolio = vi.fn(async () => portfolio)
    const orchestrator: OrchestratorPort = {
      ...base.orchestrator,
      getPortfolio,
      getChainCatalog: vi.fn(
        async () =>
          new ChainCatalog({
            1: catalogChain('Ethereum', false),
            1337: catalogChain('HyperCore', false),
            42161: catalogChain('Arbitrum', false),
            11155111: catalogChain('Sepolia', true),
            728126428: catalogChain('Tron', false),
            792703809: catalogChain('Solana', false),
          }),
      ),
    }
    const workflows = createCoreComposition(base.context.sdk, {
      ...base.dependencies,
      orchestrator,
    }).createAccount(base.context).workflows

    await expect(workflows.getPortfolio(base.context, false)).resolves.toBe(
      portfolio,
    )
    await expect(workflows.getPortfolio(base.context, true)).resolves.toBe(
      portfolio,
    )
    expect(getPortfolio).toHaveBeenCalledTimes(2)
    expect(getPortfolio).toHaveBeenNthCalledWith(1, {
      account: expect.any(String),
      chainIds: [1, 42161],
    })
    expect(getPortfolio).toHaveBeenNthCalledWith(2, {
      account: expect.any(String),
      chainIds: [11155111],
    })
  })

  test('rejects portfolio reads without an EIP-155 catalog chain', async () => {
    const base = fixture()
    const getPortfolio = vi.fn(async () => ({ tokens: [] }))
    const orchestrator: OrchestratorPort = {
      ...base.orchestrator,
      getPortfolio,
      getChainCatalog: vi.fn(
        async () =>
          new ChainCatalog({
            1337: catalogChain('HyperCore', false),
            728126428: catalogChain('Tron', false),
            792703809: catalogChain('Solana', false),
          }),
      ),
    }
    const workflows = createCoreComposition(base.context.sdk, {
      ...base.dependencies,
      orchestrator,
    }).createAccount(base.context).workflows

    await expect(workflows.getPortfolio(base.context, false)).rejects.toThrow(
      'No EVM chain is available for portfolio account resolution',
    )
    expect(getPortfolio).not.toHaveBeenCalled()
  })

  test('reads HCA owners through the explicitly configured factory', async () => {
    const base = fixture()
    const factory = `0x${'33'.repeat(20)}` as const
    const initDataFactory = `0x${'44'.repeat(20)}` as const
    const validator = `0x${'55'.repeat(20)}` as const
    const readContract = vi.fn(async () => validator)
    const multicall = vi.fn(async () => [
      { result: [owner.address] },
      { result: 1n },
    ])
    const dependencies = {
      ...base.dependencies,
      rpc: {
        forChain: () => ({
          getCode: vi.fn(async () => ({ code: undefined })),
          getTransactionCount: vi.fn(async () => 0n),
          readContract: readContract as RpcReadPort['readContract'],
          multicall: multicall as RpcReadPort['multicall'],
        }),
      },
    } satisfies CoreDependencies
    const context = {
      ...base.context,
      method: 'get-owners' as const,
      account: resolveAccountConfig(base.context.sdk, {
        account: { type: 'hca', factory },
        owners: { type: 'ens', owners: [{ account: owner }] },
        initData: {
          address: target,
          factory: initDataFactory,
          factoryData: '0x',
          intentExecutorInstalled: false,
        },
      }),
    }
    const workflows = createCoreComposition(
      base.context.sdk,
      dependencies,
    ).createAccount(context).workflows

    await expect(workflows.getOwners(context, chain)).resolves.toEqual({
      accounts: [owner.address],
      threshold: 1,
    })
    expect(readContract).toHaveBeenCalledWith(
      { chain },
      expect.objectContaining({
        address: factory,
        functionName: 'initDataParser',
      }),
    )
    expect(multicall).toHaveBeenCalledWith(
      { chain },
      expect.arrayContaining([expect.objectContaining({ address: validator })]),
    )
  })

  test('reads ECDSA owners through the configured validator', async () => {
    const base = fixture()
    const validator = `0x${'66'.repeat(20)}` as const
    const multicall = vi.fn(async () => [
      { result: [owner.address] },
      { result: 1n },
    ])
    const dependencies = {
      ...base.dependencies,
      rpc: {
        forChain: () => ({
          getCode: vi.fn(async () => ({ code: undefined })),
          getTransactionCount: vi.fn(async () => 0n),
          readContract: vi.fn() as RpcReadPort['readContract'],
          multicall: multicall as RpcReadPort['multicall'],
        }),
      },
    } satisfies CoreDependencies
    const context = {
      ...base.context,
      method: 'get-owners' as const,
      account: resolveAccountConfig(base.context.sdk, {
        account: { type: 'nexus', version: '1.2.1' },
        owners: { type: 'ecdsa', accounts: [owner], module: validator },
        initData: { address: target },
      }),
    }
    const workflows = createCoreComposition(
      base.context.sdk,
      dependencies,
    ).createAccount(context).workflows

    await expect(workflows.getOwners(context, chain)).resolves.toEqual({
      accounts: [owner.address],
      threshold: 1,
    })
    expect(multicall).toHaveBeenCalledWith(
      { chain },
      expect.arrayContaining([expect.objectContaining({ address: validator })]),
    )
  })

  test('signs messages and typed data with Smart Session owners', async () => {
    const { composition, context } = fixture()
    const workflows = composition.createAccount(context).workflows
    const session = toSession({
      chain: { id: 1 } as never,
      owners: { type: 'ecdsa', accounts: [owner] },
    })
    const signers = {
      kind: 'smart-session' as const,
      byChain: { 1: { session } },
    }
    const typedData = {
      domain: { chainId: 1, verifyingContract: target },
      types: { Test: [{ name: 'value', type: 'uint256' }] },
      primaryType: 'Test',
      message: { value: 1n },
    } as const

    const message = await workflows.signMessage(context, {
      message: 'hello',
      chain,
      signers,
    })
    const typed = await workflows.signTypedData(context, {
      typedData,
      chain,
      signers,
    })

    expect(message.signature).toMatch(/^0x/u)
    expect(typed.signature).toMatch(/^0x/u)
    expect(
      Object.keys(message.transcript.stages[0]?.results ?? {}),
    ).toHaveLength(1)
    expect(Object.keys(typed.transcript.stages[0]?.results ?? {})).toHaveLength(
      1,
    )
  })

  test.each([
    {
      signing: { mode: 'disabled' as const },
      error: 'signing disabled',
    },
    {
      signing: {
        mode: 'scoped' as const,
        allowedContents: [
          {
            domain: { chainId: 1, verifyingContract: target },
            types: { Test: [{ name: 'value', type: 'uint256' }] },
            primaryType: 'Test',
          },
        ],
      },
      error: 'safe ERC-7739 emission',
    },
  ])(
    'rejects $signing.mode Smart Session direct signing before invoking a signer',
    async ({ signing, error }) => {
      const base = fixture()
      const invoke = vi.fn()
      const workflows = createCoreComposition(base.context.sdk, {
        ...base.dependencies,
        signerInvoker: { invoke },
      }).createAccount(base.context).workflows
      const session = toSession({
        chain: { id: 1 } as never,
        owners: { type: 'ecdsa', accounts: [owner] },
        signing,
      })
      const signers = {
        kind: 'smart-session' as const,
        byChain: { 1: { session } },
      }
      const typedData = {
        domain: { chainId: 1, verifyingContract: target },
        types: { Test: [{ name: 'value', type: 'uint256' }] },
        primaryType: 'Test',
        message: { value: 1n },
      } as const

      await expect(
        workflows.signMessage(base.context, {
          message: 'hello',
          chain,
          signers,
        }),
      ).rejects.toThrow(error)
      await expect(
        workflows.signTypedData(base.context, {
          typedData,
          chain,
          signers,
        }),
      ).rejects.toThrow(error)
      expect(invoke).not.toHaveBeenCalled()
    },
  )

  test('signs chainless Nexus init typed data without switching a wallet chain', async () => {
    const base = fixture()
    const request = vi.fn(async () => null)
    const signTypedData = vi.fn(async () => `0x${'11'.repeat(64)}1b` as Hex)
    const eoa = {
      address: owner.address,
      client: { transport: { request } },
      signTypedData,
    } as unknown as Account
    const signingContext = {
      ...base.context,
      method: 'sign-eip7702-init-data' as const,
      account: resolveAccountConfig(base.context.sdk, {
        account: { type: 'nexus', version: '1.2.0' },
        owners: { type: 'ecdsa', accounts: [owner] },
        eoa,
      }),
    }
    const workflows = base.composition.createAccount(signingContext).workflows

    await workflows.signEip7702InitData(signingContext)

    expect(signTypedData).toHaveBeenCalledOnce()
    expect(request).not.toHaveBeenCalled()
  })

  test('uses the single session chain for Startale K1 enablement', async () => {
    const base = fixture()
    const invoke = vi.fn(async () => ({
      kind: 'ecdsa-signature' as const,
      signature: `0x${'11'.repeat(64)}1b` as Hex,
    }))
    const dependencies = {
      ...base.dependencies,
      signerInvoker: { invoke },
    } satisfies CoreDependencies
    const startaleContext = {
      ...base.context,
      method: 'sign-enable-session' as const,
      account: resolveAccountConfig(base.context.sdk, {
        account: { type: 'startale' },
        owners: {
          type: 'ecdsa',
          accounts: [owner],
          module: K1_DEFAULT_VALIDATOR_ADDRESS,
        },
      }),
    }
    const workflows = createCoreComposition(
      base.context.sdk,
      dependencies,
    ).createAccount(startaleContext).workflows
    const session = toSession({
      chain: baseChain,
      owners: { type: 'ecdsa', accounts: [owner] },
    })
    const details = await getSessionDetails({
      account: owner.address,
      sessions: [session],
      environment: 'production',
      readNonce: async () => 0n,
    })

    await workflows.signEnableSession(startaleContext, details)

    expect(invoke).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        chain: expect.objectContaining({ id: baseChain.id }),
      }),
    )
  })

  test('rejects multi-chain Startale K1 enablement before signing', async () => {
    const base = fixture()
    const invoke = vi.fn()
    const dependencies = {
      ...base.dependencies,
      signerInvoker: { invoke },
    } satisfies CoreDependencies
    const startaleContext = {
      ...base.context,
      method: 'sign-enable-session' as const,
      account: resolveAccountConfig(base.context.sdk, {
        account: { type: 'startale' },
        owners: {
          type: 'ecdsa',
          accounts: [owner],
          module: K1_DEFAULT_VALIDATOR_ADDRESS,
        },
      }),
    }
    const workflows = createCoreComposition(
      base.context.sdk,
      dependencies,
    ).createAccount(startaleContext).workflows
    const details = await getSessionDetails({
      account: owner.address,
      sessions: [
        toSession({
          chain: baseChain,
          owners: { type: 'ecdsa', accounts: [owner] },
        }),
        toSession({
          chain: arbitrum,
          owners: { type: 'ecdsa', accounts: [owner] },
        }),
      ],
      environment: 'production',
      readNonce: async () => 0n,
    })

    await expect(
      workflows.signEnableSession(startaleContext, details),
    ).rejects.toThrow(
      'Startale accounts with K1 validator do not support multi-chain session enable',
    )
    expect(invoke).not.toHaveBeenCalled()
  })

  test('validateSession records code mismatches before catalog refusals; creation fails first', async () => {
    const base = fixture()
    const canonical = '0x1111111111111111111111111111111111111111' as const
    const copy = '0x2222222222222222222222222222222222222222' as const
    const getCode = vi.fn(async (_context: unknown, address: Address) => ({
      code: address === canonical ? ('0x1234' as const) : ('0x5678' as const),
    }))
    const composition = createCoreComposition(base.context.sdk, {
      ...base.dependencies,
      rpc: {
        forChain: () => ({ ...base.dependencies.rpc.forChain(), getCode }),
      },
    })
    const definition = {
      chain: baseChain,
      owners: { type: 'ecdsa' as const, accounts: [owner] },
      policyAddresses: {
        universalAction: canonical,
        universalActionCopies: [copy],
      },
    }
    const result = await composition.project.validateSession(definition)
    expect(result.refusals.map(({ code }) => code)).toEqual([
      'UNIVERSAL_ACTION_COPY_CODE_MISMATCH',
      'WRAPPED_NATIVE_TOKEN_UNSERVED',
    ])
    expect(getCode).toHaveBeenCalledTimes(2)
    await expect(
      composition.project.createSession(definition),
    ).rejects.toMatchObject({ code: result.refusals[0].code })
  })

  test('online session creation and validation share served catalog and exact deployed-copy checks', async () => {
    const base = fixture()
    const getCode = vi.fn(async () => ({ code: '0x1234' as const }))
    const getChainCatalog = vi.fn(
      async () =>
        new ChainCatalog({
          [baseChain.id]: {
            name: 'Base',
            testnet: false,
            supportedTokens: 'all',
            wrappedNativeToken: {
              symbol: 'WETH',
              address: '0x4200000000000000000000000000000000000006',
              decimals: 18,
            },
            settlement: SETTLEMENT_CATALOG[baseChain.id],
          },
          [arbitrum.id]: {
            name: 'Arbitrum',
            testnet: false,
            supportedTokens: 'all',
            settlement: SETTLEMENT_CATALOG[arbitrum.id],
          },
        }),
    )
    const composition = createCoreComposition(base.context.sdk, {
      ...base.dependencies,
      rpc: {
        forChain: () => ({ ...base.dependencies.rpc.forChain(), getCode }),
      },
      orchestrator: { ...base.orchestrator, getChainCatalog },
    })
    const definition = {
      chain: baseChain,
      owners: { type: 'ecdsa' as const, accounts: [owner] },
      account: owner.address,
      crossChainPermits: [
        {
          from: {
            chain: baseChain,
            token: SETTLEMENT_CATALOG[baseChain.id].cctp!.usdc,
            maxAmount: 100n,
          },
          to: {
            chain: arbitrum,
            token: SETTLEMENT_CATALOG[arbitrum.id].cctp!.usdc,
          },
          settlementLayers: ['CCTP' as const],
        },
      ],
    }
    const session = await composition.project.createSession(definition)
    const validation = await composition.project.validateSession(definition)
    expect(validation.refusals).toEqual([])
    expect(validation.access).toEqual(session.access)
    expect(session.settlementLayers).toEqual(['CCTP'])
    expect(getCode).toHaveBeenCalled()
    expect(getChainCatalog).toHaveBeenCalledTimes(2)
    getCode.mockRejectedValueOnce(new Error('RPC unavailable'))
    await expect(
      composition.project.validateSession(definition),
    ).rejects.toThrow('RPC unavailable')
    expect(getChainCatalog).toHaveBeenCalledTimes(2)
  })

  test('session details use coherent reads and require budget-reset consent', async () => {
    const base = fixture()
    const readContract = vi.fn(async () => 7n)
    const multicall = vi.fn(async () => [{ result: 7n }, { result: true }])
    const composition = createCoreComposition(base.context.sdk, {
      ...base.dependencies,
      rpc: {
        forChain: () =>
          ({
            ...base.dependencies.rpc.forChain(),
            readContract,
            multicall,
          }) as RpcReadPort,
      },
    })
    const session = {
      ...toSession({
        chain: baseChain,
        owners: { type: 'ecdsa', accounts: [owner] },
      }),
      lifetimeBudget: true as const,
    }
    const workflows = composition.createAccount(base.context).workflows
    await expect(
      workflows.getSessionDetails(base.context, [session]),
    ).rejects.toThrow('already enabled')
    expect(multicall).toHaveBeenCalledOnce()
    expect(readContract).not.toHaveBeenCalled()
    const details = await workflows.getSessionDetails(base.context, [session], {
      allowBudgetReset: true,
    })
    expect(details.nonces).toEqual([7n])
    expect(readContract).toHaveBeenCalledOnce()
    multicall.mockResolvedValueOnce([])
    await expect(
      workflows.getSessionDetails(base.context, [session]),
    ).rejects.toThrow('Could not read')
    expect(readContract).toHaveBeenCalledOnce()
  })

  test('createSession resolves the wrapped-native token from the chain catalog', async () => {
    const base = fixture()
    const weth = '0x4200000000000000000000000000000000000006'
    const composition = createCoreComposition(base.context.sdk, {
      ...base.dependencies,
      orchestrator: {
        ...base.orchestrator,
        getChainCatalog: vi.fn(
          async () =>
            new ChainCatalog({
              [baseChain.id]: {
                name: 'Base',
                testnet: false,
                supportedTokens: 'all',
                wrappedNativeToken: {
                  symbol: 'WETH',
                  address: weth,
                  decimals: 18,
                },
              },
            }),
        ),
      },
    })

    const session = await composition.project.createSession({
      chain: baseChain,
      owners: { type: 'ecdsa', accounts: [owner] },
      permissions: [
        {
          abi: erc20Abi,
          address: '0x1111111111111111111111111111111111111111',
          functions: { transfer: {} },
        },
      ],
    })

    // The resolved wrapped-native token drives the injected native-wrap action.
    expect(
      session.actions.some(
        (action) => action.actionTarget.toLowerCase() === weth,
      ),
    ).toBe(true)
  })

  test('createSession fails fast when the chain has no wrapped-native token', async () => {
    const base = fixture()
    const composition = createCoreComposition(base.context.sdk, {
      ...base.dependencies,
      orchestrator: {
        ...base.orchestrator,
        getChainCatalog: vi.fn(
          async () =>
            new ChainCatalog({
              [baseChain.id]: {
                name: 'Base',
                testnet: false,
                supportedTokens: 'all',
              },
            }),
        ),
      },
    })

    await expect(
      composition.project.createSession({
        chain: baseChain,
        owners: { type: 'ecdsa', accounts: [owner] },
      }),
    ).rejects.toThrow('no wrapped-native token')
  })
})
