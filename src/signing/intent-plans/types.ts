import type { Hex, TypedDataDefinition } from 'viem'
import type { EvmChainReference } from '../../chains/types'
import type { ResolvedSessionSignerSet } from '../../modules/validators/smart-sessions/types'
import type {
  ArtifactAssemblyPlan,
  ConfiguredValidatorTopology,
  EffectiveSignerSelection,
  SignatureUsage,
  SigningBatch,
  SigningPayloadRegistry,
  SigningReadCheckpoint,
  SigningTaskTemplate,
} from '../types'

export type PreparedIntentSignatureMode =
  | 'default'
  | 'session'
  | 'session-with-execution-verification'

export interface IntentSigningPayload {
  readonly id: Hex
  readonly chain: EvmChainReference
  readonly typedData: TypedDataDefinition
  readonly usage: SignatureUsage
}

/**
 * Reuse of an earlier slot's signature.
 *
 * Permitted only where the payload, the account, the authority and the
 * validating chain are genuinely identical — a repeated destination payload is
 * still its own authorisation slot, it just happens to be satisfiable by the
 * same bytes.
 * `pre-claim` picks that half out of a session claim pair.
 */
export interface IntentSignatureReuse {
  readonly artifactId: string
  readonly selection: 'whole' | 'pre-claim'
}

export interface IntentSigningRequest {
  readonly index: number
  readonly purpose:
    | 'originAuthorization'
    | 'destinationAuthorization'
    | 'targetExecutionAuthorization'
  readonly artifactId: string
  readonly payload: IntentSigningPayload
  /**
   * The chain whose account validates this proof's envelope. Equals
   * `payload.chain` (the signing domain) except for a smart-session
   * destination authorization of an intent whose own account executes
   * destination calls.
   */
  readonly validationChain: EvmChainReference
  readonly shape: 'hex' | 'session-claims'
  readonly reuse?: IntentSignatureReuse
}

export interface IntentArtifactRequirement {
  readonly id: string
  readonly usage: SignatureUsage
  readonly payloadId: Hex
  readonly cardinality: 'one' | 'per-origin'
  readonly shape: 'hex' | 'session-claims'
}

export interface IntentSigningInput {
  readonly id: Hex
  readonly preparedSignatureMode: PreparedIntentSignatureMode
  readonly configuredTopology: ConfiguredValidatorTopology
  readonly effectiveSelection: EffectiveSignerSelection
  readonly requests: readonly IntentSigningRequest[]
  readonly artifacts: readonly IntentArtifactRequirement[]
}

export interface IntentAuthorizations {
  readonly signing: IntentSigningInput
  readonly resolvedSessions?: Readonly<Record<number, ResolvedSessionSignerSet>>
  readonly sessionEnvironment?: 'production' | 'development'
}

export interface IntentSigningStageInput {
  readonly id: string
  readonly checkpoint: SigningReadCheckpoint
  readonly priorOutputs: readonly {
    readonly stageId: string
    readonly outputId: string
    readonly selection: 'whole' | 'pre-claim'
  }[]
  readonly tasks: readonly SigningTaskTemplate[]
  readonly schedule: readonly SigningBatch[]
  readonly artifacts: readonly Omit<ArtifactAssemblyPlan, 'stageId'>[]
}

export interface IntentSigningPlanCreationInput {
  readonly intent: IntentSigningInput
  readonly stages: readonly IntentSigningStageInput[]
  readonly payloads: SigningPayloadRegistry
}
