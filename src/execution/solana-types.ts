import type {
  SolanaAddress,
  SolanaChain,
  SolanaInstruction,
  SolanaInstructionInput,
} from '../chains/non-evm'

/** Instructions the account's Swig runs in one sponsored Solana transaction. */
export interface SolanaExecutionInput {
  readonly chain: SolanaChain
  /** Instructions run in order. Only the Swig wallet may sign for an account. */
  readonly instructions: readonly [
    SolanaInstructionInput,
    ...SolanaInstructionInput[],
  ]
}

/** A Solana signing handle bound to the account instance that prepared it. */
class PreparedSolanaExecution {
  private declare readonly solanaExecutionHandle: never
  readonly chain: SolanaChain['caip2']
  /** The Swig state account that runs the instructions. */
  readonly swig: SolanaAddress
  /** The Swig role the owner signs for. */
  readonly roleId: number

  constructor(params: {
    readonly chain: SolanaChain['caip2']
    readonly swig: SolanaAddress
    readonly roleId: number
  }) {
    this.chain = params.chain
    this.swig = params.swig
    this.roleId = params.roleId
    Object.freeze(this)
  }
}

export { PreparedSolanaExecution }

/** Signed Swig instructions, valid for about 24 seconds after signing. */
export interface SignedSolanaExecution
  extends Readonly<PreparedSolanaExecution> {
  readonly intentId: bigint
  /** The slot the signature is pinned to. It expires 60 slots later. */
  readonly slot: bigint
  /** Unix seconds after which the relayer stops trying to land it. */
  readonly expires: bigint
  /** The instructions to land, with the owner's authorization inside them. */
  readonly instructions: readonly SolanaInstruction[]
}

/** A submitted Solana execution, bound to the account instance that submitted it. */
class SubmittedSolanaExecution {
  private declare readonly solanaSubmissionHandle: never
  readonly chain: SolanaChain['caip2']
  readonly swig: SolanaAddress
  readonly intentId: bigint
  /** Unix seconds after which the execution can no longer run. */
  readonly expires: bigint

  constructor(params: {
    readonly chain: SolanaChain['caip2']
    readonly swig: SolanaAddress
    readonly intentId: bigint
    readonly expires: bigint
  }) {
    this.chain = params.chain
    this.swig = params.swig
    this.intentId = params.intentId
    this.expires = params.expires
    Object.freeze(this)
  }
}

export { SubmittedSolanaExecution }

/** The Solana transaction that ran a submitted execution. */
export interface SolanaExecutionReceipt {
  readonly signature: string
  readonly slot: bigint
}
