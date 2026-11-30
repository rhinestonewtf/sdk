---
'@rhinestone/sdk': minor
---

Forward `customDeadline` on EVM-to-EVM cross-chain transactions instead of refusing them in the client. The orchestrator decides which routes can honour the deadline and refuses the rest with a `422` `INVALID_CUSTOM_DEADLINE`. A non-EVM or HyperCore destination is still refused locally.
