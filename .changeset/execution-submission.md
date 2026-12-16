---
'@rhinestone/sdk': minor
---

Add `account.submitExecution` and a `waitForExecution` overload to relay a signed execution through the Rhinestone orchestrator (development only for now) and wait for it onchain. The SDK never signs on its own: `replace` is called once, only after a failed or timed-out submission whose signed expiry is final with no execution found. `ExecutionExpiredError` is likewise final; `WaitForExecutionTimeoutError` means the execution can still run.
