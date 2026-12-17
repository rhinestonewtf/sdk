---
'@rhinestone/sdk': minor
---

Add sponsored Solana execution through the account's Swig (development only for now). `prepareExecution`, `signExecution`, `submitExecution` and `waitForExecution` accept Solana instructions on accounts with a Solana `owner`; an account managing both VMs routes each step by its input. The Swig must already exist with a v2 layout and a secp256k1 or passkey role for the owner. A signature expires 60 slots, about 24 seconds, after signing. Instructions that need another signer or set the compute budget throw the new `SolanaInstructionNotSupportedError`. `/solana` exports `ManagedSolanaAccount` and the Solana execution types.
