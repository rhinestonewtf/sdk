---
'@rhinestone/sdk': major
---

Remove v1 transactions, quote signing, sponsorship approvals, `deploy`, `setup`, and intent status polling. For same-chain sponsored EVM calls, use `prepareExecution` → `signExecution` → `submitExecution` → `waitForExecution` on the same account:

```ts
const prepared = await account.prepareExecution({ chain, calls })
const signed = await account.signExecution(prepared)
const submitted = await account.submitExecution(signed)
const receipt = await account.waitForExecution(submitted)
```

Submission currently requires the development environment. This flow does not replace cross-chain transfers or Solana transactions. UserOperations and direct message and typed-data signing remain available.
