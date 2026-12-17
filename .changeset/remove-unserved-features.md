---
'@rhinestone/sdk': major
---

Remove execution paths and integrations unavailable in v4.

- Replace UserOperations and bundler/paymaster settings with `prepareExecution` → `signExecution` → `submitExecution` → `waitForExecution`. Preparation accepts action builders alongside direct calls.
- Use a deployed or delegated account. Replace `deploy(account)` with an external factory transaction using `account.getInitData()`.
- Replace `experimental_jwt` and `/jwt-server` with `auth: { mode: 'apiKey', apiKey }` in a trusted environment.
- Remove guardian signing and `/actions/recovery`. Keep existing `recovery` settings to preserve account addresses.
- Remove `/hypercore`, HyperCore and Stellar destinations, and their related types.
