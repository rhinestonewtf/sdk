import { base64 } from '@scure/base'
import { UnsupportedAccountCapabilityError } from '../errors/capability'
import {
  PreparedSolanaExecution,
  type SignedSolanaExecution,
  type SolanaExecutionInput,
  type SolanaExecutionReceipt,
  SubmittedSolanaExecution,
} from './solana-types'
import {
  type PreparedSwigExecution,
  prepareSwigExecution,
  type SignedSwigExecution,
  type SwigExecutionContext,
  signSwigExecution,
  submitSwigExecution,
  waitForSwigExecution,
} from './swig'
import type { WaitForExecutionOptions } from './types'

export type SolanaAccountExecution = ReturnType<
  typeof createSolanaAccountExecution
>

export function createSolanaAccountExecution(context: SwigExecutionContext) {
  const prepared = new WeakMap<PreparedSolanaExecution, PreparedSwigExecution>()
  const signed = new WeakMap<SignedSolanaExecution, SignedSwigExecution>()
  const submitted = new WeakMap<SubmittedSolanaExecution, SignedSwigExecution>()
  return {
    isSigned(value: object): value is SignedSolanaExecution {
      return signed.has(value as SignedSolanaExecution)
    },
    async prepareExecution(
      input: SolanaExecutionInput,
    ): Promise<PreparedSolanaExecution> {
      const execution = await prepareSwigExecution(context, {
        chain: input.chain.caip2,
        instructions: input.instructions,
      })
      const handle = new PreparedSolanaExecution({
        chain: execution.chain,
        swig: context.swig,
        roleId: execution.roleId,
      })
      prepared.set(handle, execution)
      return handle
    },
    async signExecution(
      handle: PreparedSolanaExecution,
    ): Promise<SignedSolanaExecution> {
      const execution = prepared.get(handle)
      if (!execution) {
        throw new UnsupportedAccountCapabilityError(
          'Use the original handle returned by prepareExecution on this account.',
        )
      }
      const result = await signSwigExecution(context, execution)
      const value = Object.freeze({
        ...handle,
        roleId: result.roleId,
        intentId: result.intentId,
        slot: result.slot,
        expires: result.expires,
        instructions: Object.freeze(
          result.instructions.map((instruction) =>
            Object.freeze({
              programId: instruction.programId,
              accounts: Object.freeze(
                instruction.accounts.map((meta) => Object.freeze({ ...meta })),
              ),
              data: base64.encode(instruction.data),
            }),
          ),
        ),
      })
      signed.set(value, result)
      return value
    },
    async submitExecution(
      value: SignedSolanaExecution,
    ): Promise<SubmittedSolanaExecution> {
      const result = signed.get(value)
      if (!result) {
        throw new UnsupportedAccountCapabilityError(
          'Submit the unchanged result of signExecution on this account.',
        )
      }
      await submitSwigExecution(context, result)
      const handle = new SubmittedSolanaExecution({
        chain: result.chain,
        swig: context.swig,
        intentId: result.intentId,
        expires: result.expires,
      })
      submitted.set(handle, result)
      return handle
    },
    async waitForExecution(
      handle: SubmittedSolanaExecution,
      options?: WaitForExecutionOptions,
    ): Promise<SolanaExecutionReceipt> {
      const result = submitted.get(handle)
      if (!result) {
        throw new UnsupportedAccountCapabilityError(
          'Use the original handle returned by submitExecution on this account.',
        )
      }
      return waitForSwigExecution(context, result, options?.timeout)
    },
  }
}
