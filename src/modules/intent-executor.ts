import {
  type Address,
  concatHex,
  decodeFunctionData,
  encodeAbiParameters,
  encodeFunctionData,
  encodePacked,
  type Hex,
  pad,
  type TypedDataDefinition,
  toHex,
  zeroAddress,
} from 'viem'
import type { Call } from '../calls/types'
import type { ResolvedModule } from './types'

export const INTENT_EXECUTOR_ADDRESS: Address =
  '0x00000000005aD9ce1f5035FD62CA96CEf16AdAAF'
export const INTENT_EXECUTOR_ADDRESS_DEV: Address =
  '0xbf9b5b917a83f8adac17b0752846d41d8d7b7e17'

export function getIntentExecutorModule(
  environment: 'production' | 'development',
): ResolvedModule {
  return {
    kind: 'executor',
    address:
      environment === 'development'
        ? INTENT_EXECUTOR_ADDRESS_DEV
        : INTENT_EXECUTOR_ADDRESS,
    initData: '0x',
    deInitData: '0x',
    additionalContext: '0x',
  }
}

export type IntentExecutorSignatureMode = 1 | 5

const ERC7579_EXECUTION = 2

export const SIGNED_EXPIRY_CHAINS: Readonly<
  Record<'production' | 'development', readonly number[]>
> = {
  production: [
    84532, 421614, 11155420, 11155111, 9746, 9745, 1, 8453, 42161, 10, 137, 56,
    43114, 100, 130, 57073, 1868, 146, 480, 999, 143, 747474, 5042, 4663, 196,
    204,
  ],
  development: [84532, 421614, 11155420, 11155111, 9746, 9745],
}

export function supportsSignedExpiry(
  environment: 'production' | 'development',
  chainId: number,
): boolean {
  return SIGNED_EXPIRY_CHAINS[environment].includes(chainId)
}

export interface IntentExecutorOperation {
  readonly chainId: number
  readonly intentExecutor: Address
  readonly account: Address
  readonly nonce: bigint
  readonly signatureMode: IntentExecutorSignatureMode
  readonly calls: readonly Call[]
  readonly expires?: bigint
}

const OPS_TYPES = {
  Op: [
    { name: 'vt', type: 'bytes32' },
    { name: 'ops', type: 'Ops[]' },
  ],
  GasRefund: [
    { name: 'token', type: 'address' },
    { name: 'exchangeRate', type: 'uint256' },
    { name: 'overhead', type: 'uint256' },
  ],
  Ops: [
    { name: 'to', type: 'address' },
    { name: 'value', type: 'uint256' },
    { name: 'data', type: 'bytes' },
  ],
} as const

export function getSingleChainOpsTypedData(
  operation: IntentExecutorOperation,
): TypedDataDefinition {
  const domain = {
    name: 'IntentExecutor',
    version: 'v0.0.1',
    chainId: operation.chainId,
    verifyingContract: operation.intentExecutor,
  }
  const op = {
    vt: encodeVt(operation.signatureMode),
    ops: executions(operation),
  }
  const gasRefund = { token: zeroAddress, exchangeRate: 0n, overhead: 0n }
  if (operation.expires !== undefined) {
    return {
      domain,
      types: {
        SingleChainOpsExp: [
          { name: 'account', type: 'address' },
          { name: 'nonce', type: 'uint256' },
          { name: 'expires', type: 'uint256' },
          { name: 'op', type: 'Op' },
          { name: 'gasRefund', type: 'GasRefund' },
        ],
        ...OPS_TYPES,
      },
      primaryType: 'SingleChainOpsExp',
      message: {
        account: operation.account,
        nonce: operation.nonce,
        expires: operation.expires,
        op,
        gasRefund,
      },
    }
  }
  return {
    domain,
    types: {
      SingleChainOps: [
        { name: 'account', type: 'address' },
        { name: 'nonce', type: 'uint256' },
        { name: 'op', type: 'Op' },
        { name: 'gasRefund', type: 'GasRefund' },
      ],
      ...OPS_TYPES,
    },
    primaryType: 'SingleChainOps',
    message: {
      account: operation.account,
      nonce: operation.nonce,
      op,
      gasRefund,
    },
  }
}

const OPERATION = {
  name: 'ops',
  type: 'tuple',
  components: [{ name: 'data', type: 'bytes' }],
} as const

const intentExecutorAbi = [
  {
    type: 'function',
    name: 'executeSinglechainOps',
    inputs: [
      {
        name: 'signedOps',
        type: 'tuple',
        components: [
          { name: 'account', type: 'address' },
          { name: 'nonce', type: 'uint256' },
          OPERATION,
          { name: 'signature', type: 'bytes' },
        ],
      },
    ],
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    name: 'executeSinglechainOpsExp',
    inputs: [
      {
        name: 'signedOps',
        type: 'tuple',
        components: [
          { name: 'account', type: 'address' },
          { name: 'nonce', type: 'uint256' },
          { name: 'expires', type: 'uint256' },
          OPERATION,
          { name: 'signature', type: 'bytes' },
        ],
      },
    ],
    outputs: [],
    stateMutability: 'nonpayable',
  },
] as const

export function decodeIntentExecutorCall(data: Hex):
  | {
      readonly account: Address
      readonly nonce: bigint
      readonly expires?: bigint
    }
  | undefined {
  try {
    const {
      args: [signedOps],
    } = decodeFunctionData({ abi: intentExecutorAbi, data })
    return {
      account: signedOps.account,
      nonce: signedOps.nonce,
      ...('expires' in signedOps ? { expires: signedOps.expires } : {}),
    }
  } catch {
    return undefined
  }
}

export function encodeIntentExecutorCall(
  operation: IntentExecutorOperation,
  signature: Hex,
): Hex {
  const ops = { data: encodeOps(operation) }
  return operation.expires === undefined
    ? encodeFunctionData({
        abi: intentExecutorAbi,
        functionName: 'executeSinglechainOps',
        args: [
          {
            account: operation.account,
            nonce: operation.nonce,
            ops,
            signature,
          },
        ],
      })
    : encodeFunctionData({
        abi: intentExecutorAbi,
        functionName: 'executeSinglechainOpsExp',
        args: [
          {
            account: operation.account,
            nonce: operation.nonce,
            expires: operation.expires,
            ops,
            signature,
          },
        ],
      })
}

function executions(operation: IntentExecutorOperation) {
  return operation.calls.map(({ target, value, data }) => ({
    to: target,
    value,
    data,
  }))
}

function encodeVt(signatureMode: IntentExecutorSignatureMode): Hex {
  return pad(
    concatHex([
      toHex(ERC7579_EXECUTION, { size: 1 }),
      toHex(signatureMode, { size: 1 }),
    ]),
    { dir: 'right' },
  )
}

function encodeOps(operation: IntentExecutorOperation): Hex {
  return encodePacked(
    ['uint8', 'uint8', 'bytes'],
    [
      ERC7579_EXECUTION,
      operation.signatureMode,
      encodeAbiParameters(
        [
          {
            type: 'tuple[]',
            components: [
              { type: 'address', name: 'to' },
              { type: 'uint256', name: 'value' },
              { type: 'bytes', name: 'data' },
            ],
          },
        ],
        [executions(operation)],
      ),
    ],
  )
}
