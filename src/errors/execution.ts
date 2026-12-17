class ExecutionError extends Error {
  private readonly _message: string
  private readonly _context: any
  private readonly _errorType: string
  private readonly _traceId: string

  constructor(params?: {
    message?: string
    context?: any
    errorType?: string
    traceId?: string
  }) {
    super()
    this._message = params?.message || 'ExecutionError'
    this._context = params?.context || {}
    this._errorType = params?.errorType || 'Unknown'
    this._traceId = params?.traceId || ''
  }

  get message() {
    return this._message
  }

  get context() {
    return this._context
  }

  get errorType() {
    return this._errorType
  }

  get traceId() {
    return this._traceId
  }
}

class SignerNotSupportedError extends ExecutionError {
  constructor(params?: {
    context?: any
    errorType?: string
    traceId?: string
  }) {
    super({
      message:
        'Sending a transaction is not supported for this type of signers. Use user operations instead.',
      ...params,
    })
  }
}

/** Thrown when persisted Solana lifecycle data is incomplete or inconsistent. */
class InvalidSolanaTransactionArtifactError extends ExecutionError {
  constructor(message: string, context?: Readonly<Record<string, unknown>>) {
    super({
      message: `Invalid Solana transaction artifact: ${message}`,
      context,
      errorType: 'InvalidSolanaTransactionArtifact',
    })
  }
}

/** A sponsored execution call tried to send native value. */
class CallValueNotSupportedError extends ExecutionError {
  constructor(params: { chainId: number; callIndex: number; value: bigint }) {
    super({
      message: `Call ${params.callIndex} on chain ${params.chainId} sends ${params.value} wei, but an IntentExecutor operation cannot carry native value. Remove \`value\`, or wrap the native token and transfer it as an ERC-20.`,
      context: { ...params },
      errorType: 'CallValueNotSupported',
    })
  }
}

/** A signed deadline is invalid or unsupported on the selected chain. */
class InvalidOperationExpiryError extends ExecutionError {
  constructor(params: {
    chainId: number
    expires: number
    now: number
    reason: 'unsupported-chain' | 'invalid'
  }) {
    super({
      message:
        params.reason === 'unsupported-chain'
          ? `The IntentExecutor on chain ${params.chainId} cannot enforce a signed expiry. Omit \`expires\` on this chain.`
          : `Expiry ${params.expires} must be a unix timestamp in whole seconds after now (${params.now}).`,
      context: { ...params },
      errorType: 'InvalidOperationExpiry',
    })
  }
}

/** A submitted execution's signed expiry passed on a finalized block without it running. */
class ExecutionExpiredError extends ExecutionError {
  constructor(params: { chainId: number; intentId: bigint; expires: bigint }) {
    super({
      message: `Execution ${params.intentId} expired at ${params.expires} on chain ${params.chainId} without running, and that is final. It is safe to prepare and sign a new execution.`,
      context: { ...params },
      errorType: 'ExecutionExpired',
    })
  }
}

/** A submitted execution has neither run nor finally expired within the wait timeout. */
class WaitForExecutionTimeoutError extends ExecutionError {
  constructor(params: { chainId: number; intentId: bigint; timeout: number }) {
    super({
      message: `Execution ${params.intentId} has neither run on chain ${params.chainId} nor finally expired after ${params.timeout} ms, so it can still run. Call \`waitForExecution\` again or pass a longer \`timeout\` instead of signing a replacement.`,
      context: { ...params },
      errorType: 'WaitForExecutionTimeout',
    })
  }
}

/** Check for a nonzero native call value in an execution. */
export function isCallValueNotSupportedError(
  error: unknown,
): error is CallValueNotSupportedError {
  return error instanceof CallValueNotSupportedError
}

/** Check for an invalid or unsupported execution deadline. */
export function isInvalidOperationExpiryError(
  error: unknown,
): error is InvalidOperationExpiryError {
  return error instanceof InvalidOperationExpiryError
}

/** Check for a submitted execution that expired without running. */
export function isExecutionExpiredError(
  error: unknown,
): error is ExecutionExpiredError {
  return error instanceof ExecutionExpiredError
}

/** Check for a submitted execution that has not run within the wait timeout. */
export function isWaitForExecutionTimeoutError(
  error: unknown,
): error is WaitForExecutionTimeoutError {
  return error instanceof WaitForExecutionTimeoutError
}

function isExecutionError(error: Error): error is ExecutionError {
  return error instanceof ExecutionError
}

function isInvalidSolanaTransactionArtifactError(
  error: unknown,
): error is InvalidSolanaTransactionArtifactError {
  return error instanceof InvalidSolanaTransactionArtifactError
}

export {
  InvalidSolanaTransactionArtifactError,
  isInvalidSolanaTransactionArtifactError,
  isExecutionError,
  CallValueNotSupportedError,
  ExecutionError,
  ExecutionExpiredError,
  InvalidOperationExpiryError,
  SignerNotSupportedError,
  WaitForExecutionTimeoutError,
}
