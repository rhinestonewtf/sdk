// The orchestrator-v2 wire for `POST /intents`: request and response bodies,
// the error envelope and its codes. Mirrors `src/intents/model.rs`,
// `src/intents/id.rs` and `src/api/error.rs` in orchestrator-v2.
import type {
  OrchestratorV2Intent,
  OrchestratorV2IntentSubmission,
  OrchestratorV2Leg,
  OrchestratorV2SolanaInstruction,
} from './types'

export interface WireIntentRequest {
  /** Decimal uint256, no leading zeros. */
  intentId: string
  quoteId?: string
  leg: WireLeg
}

export type WireLeg = WireEvmLeg | WireSvmLeg

export interface WireEvmLeg {
  type: 'evm'
  chainId: string
  calls: { to: string; data: string }[]
}

export interface WireSvmLeg {
  type: 'svm'
  chainId: string
  instructions: WireSolanaInstruction[]
  validUntil: { unixSeconds: number; slot?: string }
}

export interface WireSolanaInstruction {
  programId: string
  accounts: { pubkey: string; isSigner: boolean; isWritable: boolean }[]
  data: string
  lookupTables?: string[]
}

/** The `201` body. */
export interface WireIntentResponse {
  intentId: string
}

export interface WireErrorEnvelope {
  code: string
  message: string
  details: unknown
}

/** Every code `POST /intents` answers with. */
export type WireErrorCode =
  | 'invalid_request'
  | 'unsupported_media_type'
  | 'calls_empty'
  | 'instructions_empty'
  | 'depends_on_not_supported'
  | 'unsupported_chain'
  | 'intent_id_conflict'
  | 'submission_failed'
  | 'internal_error'

const MAX_INTENT_ID = 2n ** 256n - 1n
const CANONICAL_DECIMAL = /^(0|[1-9][0-9]*)$/

export function formatIntentId(intentId: bigint): string {
  if (
    typeof intentId !== 'bigint' ||
    intentId < 0n ||
    intentId > MAX_INTENT_ID
  ) {
    throw new RangeError(`Intent id must be a uint256, got ${intentId}.`)
  }
  return intentId.toString()
}

/** What `u256_decimal::parse` accepts, or `undefined`. */
export function parseIntentId(raw: unknown): bigint | undefined {
  if (typeof raw !== 'string' || !CANONICAL_DECIMAL.test(raw)) return undefined
  const intentId = BigInt(raw)
  return intentId <= MAX_INTENT_ID ? intentId : undefined
}

// Copied field by field, so nothing beyond the model (`dependsOn`, which the
// service refuses) rides along on a widened input.
export function toWireIntentRequest(
  intent: OrchestratorV2Intent,
): WireIntentRequest {
  return {
    intentId: formatIntentId(intent.intentId),
    ...(intent.quoteId === undefined ? {} : { quoteId: intent.quoteId }),
    leg: toWireLeg(intent.leg),
  }
}

function toWireLeg(leg: OrchestratorV2Leg): WireLeg {
  switch (leg.type) {
    case 'evm':
      return {
        type: 'evm',
        chainId: leg.chainId,
        calls: leg.calls.map(({ to, data }) => ({ to, data })),
      }
    case 'svm':
      return {
        type: 'svm',
        chainId: leg.chainId,
        instructions: leg.instructions.map(toWireInstruction),
        validUntil: {
          unixSeconds: leg.validUntil.unixSeconds,
          ...(leg.validUntil.slot === undefined
            ? {}
            : { slot: leg.validUntil.slot }),
        },
      }
    default:
      throw new TypeError(
        `Unsupported orchestrator-v2 leg type: ${String((leg as { type?: unknown }).type)}.`,
      )
  }
}

function toWireInstruction(
  instruction: OrchestratorV2SolanaInstruction,
): WireSolanaInstruction {
  return {
    programId: instruction.programId,
    accounts: instruction.accounts.map(({ pubkey, isSigner, isWritable }) => ({
      pubkey,
      isSigner,
      isWritable,
    })),
    data: instruction.data,
    ...(instruction.lookupTables === undefined
      ? {}
      : { lookupTables: [...instruction.lookupTables] }),
  }
}

/** `body` carries the folded `x-trace-id`; a missing or malformed id reads as the one sent. */
export function fromWireIntentResponse(
  body: unknown,
  submitted: bigint,
): OrchestratorV2IntentSubmission {
  const response = (body ?? {}) as Partial<WireIntentResponse> & {
    readonly traceId?: unknown
  }
  return {
    traceId: typeof response.traceId === 'string' ? response.traceId : '',
    intentId: parseIntentId(response.intentId) ?? submitted,
  }
}
