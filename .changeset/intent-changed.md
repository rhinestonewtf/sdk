---
'@rhinestone/sdk': patch
---

Fix `submitExecution` reporting orchestrator-v2's `intent_changed` response as an unknown error. It now throws `IntentSubmissionFailedError`, because the execution was stored and may already be relayed. With `replace`, the SDK waits for the original to run or finally expire before replacing it.
