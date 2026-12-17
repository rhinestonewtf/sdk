---
'@rhinestone/sdk': minor
---

Add sponsored Solana execution through the account's Swig (development only for now). `prepareExecution`, `signExecution`, `submitExecution` and `waitForExecution` accept Solana instructions on accounts with a Solana `owner`; an account managing both VMs routes each step by its input. The Swig must already exist with a v2 layout and a secp256k1 or passkey role for the owner. A signature is valid for 60 slots, about 24 seconds, from the start of signing; `signExecution` throws `ExecutionExpiredError` if the owner takes longer. Instructions that need another signer or set the compute budget throw the new `SolanaInstructionNotSupportedError`. `/solana` exports `ManagedSolanaAccount` and the Solana execution types.
