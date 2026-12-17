import type { Address, Chain } from 'viem'
import { toEvmChainReference } from '../chains/caip2'
import { normalizeTokenAddress } from '../chains/tokens'
import { UnsupportedAccountCapabilityError } from '../errors/capability'
import type {
  IntentExecutorLegCall,
  IntentExecutorOperationInput,
  PreparedIntentExecutorOperation,
} from './operation'
import type { SignedIntentExecution } from './submission'
import type { SubmittedIntentExecution } from './tracking'
import {
  type CalldataInput,
  type CallResolveContext,
  type ExecutionInput,
  type ExecutionReceipt,
  PreparedExecution,
  type SignedExecution,
  type SubmitExecutionOptions,
  SubmittedExecution,
  type WaitForExecutionOptions,
} from './types'

export interface AccountExecutionWorkflows {
  readonly callContext: (chain: Chain) => CallResolveContext
  readonly prepare: (
    input: IntentExecutorOperationInput,
  ) => Promise<PreparedIntentExecutorOperation>
  readonly sign: (
    prepared: PreparedIntentExecutorOperation,
  ) => Promise<IntentExecutorLegCall>
  readonly submit: (
    signed: SignedIntentExecution,
    replace?: () => Promise<SignedIntentExecution>,
  ) => Promise<SubmittedIntentExecution>
  readonly wait: (
    submitted: SubmittedIntentExecution,
    timeout?: number,
  ) => Promise<ExecutionReceipt>
}

export function createAccountExecution(workflows: AccountExecutionWorkflows) {
  const executions = new WeakMap<
    PreparedExecution,
    PreparedIntentExecutorOperation
  >()
  const signedExecutions = new WeakSet<SignedExecution>()
  const submittedExecutions = new WeakMap<
    SubmittedExecution,
    SubmittedIntentExecution
  >()
  const requireSigned = (signed: SignedExecution) => {
    if (!signedExecutions.has(signed)) {
      throw new UnsupportedAccountCapabilityError(
        'Submit the unchanged result of signExecution on this account.',
      )
    }
    return signed
  }
  return {
    async prepareExecution({
      chain,
      calls,
      expires,
      grant,
    }: ExecutionInput): Promise<PreparedExecution> {
      let context: CallResolveContext | undefined
      const resolved: CalldataInput[] = []
      for (const call of calls) {
        if (!('resolve' in call)) {
          resolved.push(call)
          continue
        }
        context ??= workflows.callContext(chain)
        const result = await call.resolve(context)
        if (Array.isArray(result)) resolved.push(...result)
        else resolved.push(result)
      }
      const prepared = await workflows.prepare({
        chain: toEvmChainReference(chain.id),
        calls: resolved.map((call) => normalizeCall(call, chain.id)),
        ...(expires === undefined ? {} : { expires }),
        ...(grant
          ? { grant: { ...grant, session: { ...grant.session } } }
          : {}),
      })
      const handle = new PreparedExecution(prepared)
      executions.set(handle, prepared)
      return handle
    },
    async signExecution(handle: PreparedExecution): Promise<SignedExecution> {
      const prepared = executions.get(handle)
      if (!prepared) {
        throw new UnsupportedAccountCapabilityError(
          'Use the original handle returned by prepareExecution on this account.',
        )
      }
      const call = await workflows.sign(prepared)
      const signed = Object.freeze({ ...handle, call: Object.freeze(call) })
      signedExecutions.add(signed)
      return signed
    },
    async submitExecution(
      signed: SignedExecution,
      options?: SubmitExecutionOptions,
    ): Promise<SubmittedExecution> {
      requireSigned(signed)
      const replace = options?.replace
      const submitted = await workflows.submit(
        signed,
        replace && (async () => requireSigned(await replace())),
      )
      const handle = new SubmittedExecution(submitted)
      submittedExecutions.set(handle, submitted)
      return handle
    },
    async waitForExecution(
      handle: SubmittedExecution,
      options?: WaitForExecutionOptions,
    ): Promise<ExecutionReceipt> {
      const submitted = submittedExecutions.get(handle)
      if (!submitted) {
        throw new UnsupportedAccountCapabilityError(
          'Use the original handle returned by submitExecution on this account.',
        )
      }
      return workflows.wait(submitted, options?.timeout)
    },
  }
}

export function normalizeCall(call: CalldataInput, chainId: number) {
  return {
    target: normalizeTokenAddress(call.to, chainId, false) as Address,
    value: call.value ?? 0n,
    data: call.data ?? '0x',
  }
}
