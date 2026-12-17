---
'@rhinestone/sdk': major
---

Replace `prepareTransaction`, `signTransaction`, and `submitTransaction` with the same-chain execution API. Use the same deployed or delegated Nexus account for all four steps:

```ts
const prepared = await account.prepareExecution({ chain, calls })
const signed = await account.signExecution(prepared)
const submitted = await account.submitExecution(signed)
const receipt = await account.waitForExecution(submitted)
```

Set `useDevContracts: true` for submission. `waitForExecution` now takes the submitted execution handle instead of a v1 intent result. Cross-chain transfers and Solana transactions have no replacement in this build.

Remove `getTransactionMessages`, `signIntent`, `signAuthorizations`, account `deploy` and `setup`, `getIntentStatus`, `getAuthorityStatus`, and the v1 transaction, quote, proof and sponsorship approval types. Remove the extension-token callback from JWT configuration.

Remove `addPasskey`, `removePasskey`, `addEcdsaKey`, `removeEcdsaKey` and the Swig authority-change types from `/solana`.

UserOperations, `signMessage` and `signTypedData` remain available. When signing with a Smart Session, its chain must match the requested chain, including for entries in `signers.sessions`.
