import type {
  OrchestratorV2Intent,
  OrchestratorV2IntentSubmission,
} from './types'

export interface OrchestratorV2Port {
  readonly submitIntent: (
    intent: OrchestratorV2Intent,
  ) => Promise<OrchestratorV2IntentSubmission>
}
