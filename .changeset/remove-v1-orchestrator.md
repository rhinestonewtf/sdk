---
'@rhinestone/sdk': major
---

Remove `sdk.splitIntents`, `sdk.getAppFeeBalances`, `account.getPortfolio`, and the v1-only orchestrator types, errors and guards. These queries have no v4 replacement.

Use `bridge_not_supported` instead of `depends_on_not_supported` when handling `IntentRejectedError.reason`. Only `InternalServerError` passes `isRetryable`; a stored `submission_failed` intent can still execute.

Replace `sdk.createSession` and `sdk.validateSession` with synchronous `toSession` and `validateSession` from `@rhinestone/sdk/smart-sessions`. Pass `settlement`, `wrappedNativeToken` and `useDevContracts` as needed in the second argument. Neither helper fetches chain data or verifies deployed policy bytecode.
