import type {
  OrchestratorV2Intent,
  OrchestratorV2IntentSubmission,
} from './types'

export interface OrchestratorV2Port {
  /**
   * `POST /intents`. Rejects with `IntentRejectedError`,
   * `IntentIdConflictError` or `IntentSubmissionFailedError` (`./errors`).
   */
  readonly submitIntent: (
    intent: OrchestratorV2Intent,
  ) => Promise<OrchestratorV2IntentSubmission>
}
