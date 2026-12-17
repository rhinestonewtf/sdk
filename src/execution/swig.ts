import { base64 } from '@scure/base'
import {
  type Address,
  bytesToHex,
  concat,
  type Hex,
  hexToBytes,
  keccak256,
  numberToHex,
} from 'viem'
import { SWIG_PROGRAM_ADDRESS } from '../accounts/solana/address'
import {
  assembleSecp256k1,
  assembleSecp256r1,
  prepareSwigSign,
  type SwigInstruction,
  type SwigSignPayload,
} from '../accounts/solana/sign'
import { findSwigRole, parseSwig, type SwigRole } from '../accounts/solana/swig'
import {
  type SolanaAddress,
  type SolanaInstructionInput,
  solanaAddress,
} from '../chains/non-evm'
import type { OrchestratorV2Port } from '../clients/orchestrator-v2/port'
import type {
  SolanaCommitment,
  SolanaRpcPort,
  SolanaRpcReader,
} from '../clients/solana/port'
import { UnsupportedAccountCapabilityError } from '../errors/capability'
import {
  ExecutionExpiredError,
  SolanaInstructionNotSupportedError,
  WaitForExecutionTimeoutError,
} from '../errors/execution'
import {
  normalizeP256S,
  parseWebauthnSignature,
} from '../modules/validators/webauthn'
import { normalizeRecovery } from '../signing/signers/ecdsa'
import { boundPolling, type ClockPort } from './tracking'

const SIGNATURE_VALID_SLOTS = 60n
const SLOT_MILLISECONDS = 400
const POLL_INTERVAL_MS = 1_000
const WAIT_TIMEOUT_MS = 180_000
const SIGNATURE_PAGE = 100
const COMPUTE_BUDGET_PROGRAM = 'ComputeBudget111111111111111111111111111111'
const MAX_AUTHENTICATOR_DATA_BYTES = 195
const MAX_CLIENT_DATA_JSON_BYTES = 1024
const CHAIN_IDS: Readonly<Record<string, number>> = {
  'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp': 792703809,
  'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1': 792703810,
}

type SolanaChainId = `solana:${string}`

interface PasskeyAssertion {
  readonly signature: Hex
  readonly authenticatorData: Hex
  readonly clientDataJSON: string
}

export type SwigOwnerSigner =
  | {
      readonly kind: 'secp256k1'
      readonly address: Address
      readonly signMessage: (message: string) => Promise<Hex>
    }
  | {
      readonly kind: 'secp256r1'
      readonly publicKey: Hex
      readonly sign: (challenge: Hex) => Promise<PasskeyAssertion>
    }

export interface SwigExecutionContext {
  readonly swig: SolanaAddress
  readonly wallet: SolanaAddress
  readonly signer: SwigOwnerSigner
  readonly rpc: SolanaRpcPort
  readonly orchestratorV2?: OrchestratorV2Port
  readonly clock: ClockPort
}

export interface PreparedSwigExecution {
  readonly chain: SolanaChainId
  readonly roleId: number
  readonly instructions: readonly SwigInstruction[]
}

export interface SignedSwigExecution {
  readonly chain: SolanaChainId
  readonly intentId: bigint
  readonly roleId: number
  readonly counter: number
  readonly slot: bigint
  readonly expires: bigint
  readonly instructions: readonly SwigInstruction[]
}

type SwigExecutionOutcome =
  | {
      readonly status: 'executed'
      readonly signature: string
      readonly slot: bigint
    }
  | { readonly status: 'expired' }
  | { readonly status: 'timeout' }

function chainId(chain: SolanaChainId): number {
  const id = CHAIN_IDS[chain]
  if (id === undefined) {
    throw new UnsupportedAccountCapabilityError(
      `Executions on ${chain} are not supported. Use \`solanaDevnet\` or \`solanaMainnet\`.`,
      { chain },
    )
  }
  return id
}

function key(value: string | { toBase58(): string }): SolanaAddress {
  return solanaAddress(typeof value === 'string' ? value : value.toBase58())
}

function normalizeInstruction(
  input: SolanaInstructionInput,
  instructionIndex: number,
  context: SwigExecutionContext,
): SwigInstruction {
  const refuse = (reason: string) =>
    new SolanaInstructionNotSupportedError({ instructionIndex, reason })
  let instruction: SwigInstruction
  try {
    const metas = 'keys' in input ? input.keys : input.accounts
    instruction = {
      programId: key(input.programId),
      accounts: metas.map((meta) => ({
        pubkey: key(meta.pubkey),
        isSigner: meta.isSigner === true,
        isWritable: meta.isWritable === true,
      })),
      data:
        typeof input.data === 'string'
          ? base64.decode(input.data)
          : Uint8Array.from(input.data),
    }
  } catch {
    throw refuse('it is not a valid Solana instruction')
  }
  if (instruction.programId === COMPUTE_BUDGET_PROGRAM) {
    throw refuse('the relayer sets the compute budget')
  }
  const signer = instruction.accounts.find(
    (meta) =>
      meta.isSigner &&
      meta.pubkey !== context.swig &&
      meta.pubkey !== context.wallet,
  )
  if (signer) {
    throw refuse(
      `it needs a signature from ${signer.pubkey}, and only the Swig wallet ${context.wallet} can sign`,
    )
  }
  return instruction
}

async function readRole(
  context: SwigExecutionContext,
  reader: SolanaRpcReader,
): Promise<SwigRole> {
  const account = await reader.getAccount(context.swig, 'confirmed')
  if (!account || account.owner !== SWIG_PROGRAM_ADDRESS) {
    throw new UnsupportedAccountCapabilityError(
      `Swig ${context.swig} does not exist yet. Create it, then fund its wallet ${context.wallet}.`,
      { swig: context.swig },
    )
  }
  const state = parseSwig(account.data)
  if (state.version !== 'v2') {
    throw new UnsupportedAccountCapabilityError(
      `Swig ${context.swig} uses the legacy account layout, which the SDK cannot sign for.`,
      { swig: context.swig },
    )
  }
  const { signer } = context
  const role = findSwigRole(
    state,
    signer.kind === 'secp256k1'
      ? { kind: signer.kind, address: signer.address }
      : { kind: signer.kind, publicKey: signer.publicKey },
  )
  if (!role) {
    throw new UnsupportedAccountCapabilityError(
      `The configured Solana owner has no role on Swig ${context.swig}.`,
      { swig: context.swig },
    )
  }
  return role
}

export async function prepareSwigExecution(
  context: SwigExecutionContext,
  input: {
    readonly chain: SolanaChainId
    readonly instructions: readonly SolanaInstructionInput[]
  },
): Promise<PreparedSwigExecution> {
  chainId(input.chain)
  if (input.instructions.length === 0) {
    throw new SolanaInstructionNotSupportedError({
      instructionIndex: 0,
      reason: 'an execution needs at least one instruction',
    })
  }
  const instructions = input.instructions.map((instruction, index) =>
    normalizeInstruction(instruction, index, context),
  )
  const role = await readRole(context, context.rpc.forChain(input.chain))
  return { chain: input.chain, roleId: role.id, instructions }
}

function lowS(signature: Uint8Array): Uint8Array {
  const { r, s } = parseWebauthnSignature(signature)
  return hexToBytes(
    concat([
      numberToHex(r, { size: 32 }),
      numberToHex(normalizeP256S(s), { size: 32 }),
    ]),
  )
}

async function authorize(
  signer: SwigOwnerSigner,
  payload: SwigSignPayload,
): Promise<readonly SwigInstruction[]> {
  if (signer.kind === 'secp256k1') {
    const signature = await signer.signMessage(
      new TextDecoder().decode(payload.message),
    )
    return assembleSecp256k1(payload, hexToBytes(normalizeRecovery(signature)))
  }
  const assertion = await signer.sign(bytesToHex(payload.message))
  const signature = hexToBytes(assertion.signature)
  const authenticatorData = hexToBytes(assertion.authenticatorData)
  const clientDataJSON = new TextEncoder().encode(assertion.clientDataJSON)
  if (
    signature.length < 64 ||
    authenticatorData.length > MAX_AUTHENTICATOR_DATA_BYTES ||
    clientDataJSON.length === 0 ||
    clientDataJSON.length > MAX_CLIENT_DATA_JSON_BYTES
  ) {
    throw new UnsupportedAccountCapabilityError(
      'The passkey assertion does not fit what the Swig program accepts.',
    )
  }
  return assembleSecp256r1(payload, {
    publicKey: hexToBytes(signer.publicKey),
    signature: lowS(signature),
    authenticatorData,
    clientDataJSON,
  })
}

export async function signSwigExecution(
  context: SwigExecutionContext,
  prepared: PreparedSwigExecution,
): Promise<SignedSwigExecution> {
  const reader = context.rpc.forChain(prepared.chain)
  const [slot, role] = await Promise.all([
    reader.getSlot('confirmed'),
    readRole(context, reader),
  ])
  const counter = role.counter + 1
  const instructions = await authorize(
    context.signer,
    prepareSwigSign({
      swig: context.swig,
      wallet: context.wallet,
      roleId: role.id,
      kind: role.kind,
      instructions: prepared.instructions,
      slot,
      counter,
    }),
  )
  const remaining =
    slot + SIGNATURE_VALID_SLOTS - (await reader.getSlot('confirmed'))
  const intentId = BigInt(
    keccak256(concat(instructions.map(({ data }) => data))),
  )
  const expires = BigInt(
    Math.floor(
      (context.clock.now() + Number(remaining) * SLOT_MILLISECONDS) / 1000,
    ),
  )
  if (remaining <= 0n) {
    throw new ExecutionExpiredError({
      chainId: chainId(prepared.chain),
      intentId,
      expires,
    })
  }
  return {
    chain: prepared.chain,
    intentId,
    roleId: role.id,
    counter,
    slot,
    expires,
    instructions,
  }
}

export async function submitSwigExecution(
  context: SwigExecutionContext,
  signed: SignedSwigExecution,
): Promise<void> {
  if (!context.orchestratorV2) {
    throw new UnsupportedAccountCapabilityError(
      'Submitting executions is not available in production yet. Relay the signed `instructions` yourself, or create the SDK with `useDevContracts: true`.',
    )
  }
  await context.orchestratorV2.submitIntent({
    intentId: signed.intentId,
    leg: {
      type: 'svm',
      chainId: signed.chain,
      instructions: signed.instructions.map((instruction) => ({
        programId: instruction.programId,
        accounts: instruction.accounts,
        data: base64.encode(instruction.data),
      })),
      validUntil: {
        unixSeconds: Number(signed.expires),
        slot: (signed.slot + SIGNATURE_VALID_SLOTS).toString(),
      },
    },
  })
}

function equalBytes(left: Uint8Array, right: Uint8Array): boolean {
  return (
    left.length === right.length &&
    left.every((byte, index) => byte === right[index])
  )
}

async function findExecution(
  reader: SolanaRpcReader,
  swig: SolanaAddress,
  signed: SignedSwigExecution,
  commitment: SolanaCommitment,
): Promise<{ readonly signature: string; readonly slot: bigint } | undefined> {
  const data = signed.instructions.at(-1)?.data
  const lastSlot = signed.slot + SIGNATURE_VALID_SLOTS
  let before: string | undefined
  for (;;) {
    const page = await reader.getSignatures(swig, {
      commitment,
      limit: SIGNATURE_PAGE,
      ...(before ? { before } : {}),
    })
    for (const entry of page) {
      if (entry.slot < signed.slot) return undefined
      if (entry.failed || entry.slot > lastSlot) continue
      const instructions = await reader.getInstructions(
        entry.signature,
        commitment,
      )
      const ran = instructions?.some(
        (instruction) =>
          instruction.programId === SWIG_PROGRAM_ADDRESS &&
          data !== undefined &&
          equalBytes(instruction.data, data),
      )
      if (ran) return { signature: entry.signature, slot: entry.slot }
    }
    const last = page.at(-1)
    if (page.length < SIGNATURE_PAGE || !last) return undefined
    before = last.signature
  }
}

async function mayHaveRun(
  reader: SolanaRpcReader,
  swig: SolanaAddress,
  signed: SignedSwigExecution,
): Promise<boolean> {
  const account = await reader.getAccount(swig, 'confirmed')
  if (account?.owner !== SWIG_PROGRAM_ADDRESS) return true
  try {
    const role = parseSwig(account.data).roles.find(
      ({ id }) => id === signed.roleId,
    )
    return !role || role.counter >= signed.counter
  } catch {
    return true
  }
}

async function pollExecution(
  context: SwigExecutionContext,
  signed: SignedSwigExecution,
  timeout: number,
): Promise<SwigExecutionOutcome> {
  const reader = context.rpc.forChain(signed.chain)
  const { clock } = context
  const deadline = clock.now() + timeout
  for (;;) {
    if (
      (await reader.getSlot('finalized')) >
      signed.slot + SIGNATURE_VALID_SLOTS
    ) {
      const found = await findExecution(
        reader,
        context.swig,
        signed,
        'finalized',
      )
      return found ? { status: 'executed', ...found } : { status: 'expired' }
    }
    if (await mayHaveRun(reader, context.swig, signed)) {
      const found = await findExecution(
        reader,
        context.swig,
        signed,
        'confirmed',
      )
      if (found) return { status: 'executed', ...found }
    }
    const remaining = deadline - clock.now()
    if (!(remaining > 0)) return { status: 'timeout' }
    await clock.sleep(Math.min(POLL_INTERVAL_MS, remaining))
  }
}

export async function waitForSwigExecution(
  context: SwigExecutionContext,
  signed: SignedSwigExecution,
  timeout = WAIT_TIMEOUT_MS,
): Promise<{ readonly signature: string; readonly slot: bigint }> {
  const outcome = await boundPolling(
    context.clock,
    pollExecution(context, signed, timeout),
    timeout,
  )
  const params = { chainId: chainId(signed.chain), intentId: signed.intentId }
  switch (outcome.status) {
    case 'executed':
      return { signature: outcome.signature, slot: outcome.slot }
    case 'expired':
      throw new ExecutionExpiredError({ ...params, expires: signed.expires })
    case 'timeout':
      throw new WaitForExecutionTimeoutError({ ...params, timeout })
  }
}
