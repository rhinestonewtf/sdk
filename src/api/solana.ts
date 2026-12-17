import { compressedCurvePoint } from '../accounts/solana/keys'
import type { SolanaOwner } from '../config/account'
import {
  AccountVmNotConfiguredError,
  InvalidAccountConfigError,
  UnsupportedAccountCapabilityError,
} from '../errors/capability'
import type { SolanaAccountExecution } from '../execution/solana-account'
import {
  PreparedSolanaExecution,
  SubmittedSolanaExecution,
} from '../execution/solana-types'
import type { SwigOwnerSigner } from '../execution/swig'

interface ExecutionMethods {
  prepareExecution(input: never): Promise<unknown>
  signExecution(prepared: never): Promise<unknown>
  submitExecution(signed: never, options?: never): Promise<unknown>
  waitForExecution(submitted: never, options?: never): Promise<unknown>
}

export function swigSigner(owner: SolanaOwner): SwigOwnerSigner {
  if (owner.type === 'passkey') {
    const publicKey = compressedCurvePoint('secp256r1', owner.account.publicKey)
    if (!publicKey) {
      throw new InvalidAccountConfigError(
        "The passkey's public key is not a point on P-256.",
      )
    }
    return {
      kind: 'secp256r1',
      publicKey,
      async sign(challenge) {
        const { signature, webauthn } = await owner.account.sign({
          hash: challenge,
        })
        return {
          signature,
          authenticatorData: webauthn.authenticatorData,
          clientDataJSON: webauthn.clientDataJSON,
        }
      },
    }
  }
  const { account } = owner
  return {
    kind: 'secp256k1',
    address: account.address,
    signMessage(message) {
      if (!account.signMessage) {
        throw new UnsupportedAccountCapabilityError(
          'The Solana ECDSA owner cannot sign messages. Use a viem local account.',
        )
      }
      return account.signMessage({ message })
    },
  }
}

function isSolanaInput(input: unknown): boolean {
  const chain =
    typeof input === 'object' && input !== null && 'chain' in input
      ? input.chain
      : undefined
  return (
    typeof chain === 'object' &&
    chain !== null &&
    'caip2' in chain &&
    typeof chain.caip2 === 'string' &&
    chain.caip2.startsWith('solana:')
  )
}

/** Route each execution step to the VM its input or handle belongs to. */
export function executionMethods(
  solana: SolanaAccountExecution | undefined,
  evm?: ExecutionMethods,
): ExecutionMethods {
  const vm = (isSolana: boolean) => {
    if (evm && !isSolana) return { evm }
    if (!solana) throw new AccountVmNotConfiguredError('solana')
    return { solana }
  }
  return {
    prepareExecution: async (input: unknown) => {
      const isSolana = isSolanaInput(input)
      if (!isSolana && !evm) throw new AccountVmNotConfiguredError('evm')
      const target = vm(isSolana)
      return target.evm
        ? target.evm.prepareExecution(input as never)
        : target.solana.prepareExecution(input as never)
    },
    signExecution: async (prepared: unknown) => {
      const target = vm(prepared instanceof PreparedSolanaExecution)
      return target.evm
        ? target.evm.signExecution(prepared as never)
        : target.solana.signExecution(prepared as never)
    },
    submitExecution: async (signed: unknown, options?: unknown) => {
      const target = vm(solana?.isSigned(signed as object) === true)
      return target.evm
        ? target.evm.submitExecution(signed as never, options as never)
        : target.solana.submitExecution(signed as never)
    },
    waitForExecution: async (submitted: unknown, options?: unknown) => {
      const target = vm(submitted instanceof SubmittedSolanaExecution)
      return target.evm
        ? target.evm.waitForExecution(submitted as never, options as never)
        : target.solana.waitForExecution(submitted as never, options as never)
    },
  }
}
