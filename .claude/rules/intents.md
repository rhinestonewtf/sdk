---
paths:
  - "src/execution/**"
  - "src/signing/**"
---

# Intents and signing

- A validator or account route that binds the chain id into the signed hash must refuse payloads where
  `signatureSpansMultipleChains` is true, as quorum and Startale K1 (`typed-data.ts`) and smart sessions
  (`session-signing.ts`) do. The orchestrator cannot refuse them, because no request field names the client's validator.
