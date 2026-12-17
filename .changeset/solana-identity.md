---
'@rhinestone/sdk': major
---

Remove `endpointUrl` from `RhinestoneSDK` configuration. `createAccount` derives Swig addresses offline in both environments. To reuse an existing Swig, pass its state address as `solana.swig`, not the wallet returned by `getAddress('solana')`.

Catch `InvalidAccountConfigError` instead of `ManagedSolanaAccountNotSupportedError` for invalid Solana owners. The SDK now checks supplied owner keys even for an explicit Swig. Remove imports of `InvalidSolanaTransactionArtifactError` and `isInvalidSolanaTransactionArtifactError` from `/errors` along with the v1 transaction flow.
