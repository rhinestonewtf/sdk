import type { Address } from 'viem'
import { toEvmChainReference } from '../chains/caip2'
import { IntentSubmissionFailedError } from '../clients/orchestrator-v2/errors'
import type { OrchestratorV2Port } from '../clients/orchestrator-v2/port'
import { UnsupportedAccountCapabilityError } from '../errors/capability'
import type { IntentExecutorLegCall } from './operation'
import {
  type ExecutionTrackingContext,
  type SubmittedIntentExecution,
  trackExecution,
} from './tracking'

const REPLACEMENT_TIMEOUT_MS = 3_600_000

export interface SignedIntentExecution {
  readonly account: Address
  readonly chainId: number
  readonly intentId: bigint
  readonly expires?: bigint
  readonly call: IntentExecutorLegCall
}

export async function submitIntentExecution(
  client: OrchestratorV2Port | undefined,
  tracking: ExecutionTrackingContext,
  signed: SignedIntentExecution,
  replace?: () => Promise<SignedIntentExecution>,
): Promise<SubmittedIntentExecution> {
  if (!client) {
    throw new UnsupportedAccountCapabilityError(
      'Submitting executions is not available in production yet. Relay the signed `call` yourself, or create the SDK with `useDevContracts: true`.',
    )
  }
  const { account, intentId, expires, call } = signed
  const chain = toEvmChainReference(signed.chainId)
  const rpc = tracking.rpc.forChain(chain)
  const { number: fromBlock } = await rpc.getHead('latest')
  const submitted: SubmittedIntentExecution = {
    account,
    chain,
    intentId,
    fromBlock,
    ...(expires === undefined ? {} : { expires }),
  }
  try {
    await client.submitIntent({
      intentId,
      leg: { type: 'evm', chainId: chain.caip2, calls: [call] },
    })
    return submitted
  } catch (error) {
    if (!replace || expires === undefined || !isAmbiguous(error)) {
      throw error
    }
    const outcome = await trackExecution(
      tracking,
      submitted,
      REPLACEMENT_TIMEOUT_MS,
    )
    if (outcome.status === 'executed') return submitted
    if (outcome.status === 'timeout') throw error
    const replacement = await replace()
    if (replacement.chainId !== chain.id || replacement.intentId === intentId) {
      throw new UnsupportedAccountCapabilityError(
        `\`replace\` must prepare and sign a new execution on chain ${chain.id}.`,
        { chainId: chain.id },
      )
    }
    return submitIntentExecution(client, tracking, replacement)
  }
}

function isAmbiguous(error: unknown): boolean {
  if (error instanceof IntentSubmissionFailedError) return true
  const failure = error instanceof Error ? error : undefined
  const cause = failure?.cause ?? failure
  return (
    failure?.name === 'TimeoutError' ||
    (typeof cause === 'object' &&
      cause !== null &&
      'code' in cause &&
      [
        'ETIMEDOUT',
        'UND_ERR_CONNECT_TIMEOUT',
        'UND_ERR_HEADERS_TIMEOUT',
        'UND_ERR_BODY_TIMEOUT',
      ].includes(String(cause.code)))
  )
}
