import { describe, expect, test } from 'vitest'
import type { OrchestratorV2Intent } from './types'
import {
  formatIntentId,
  fromWireIntentResponse,
  parseIntentId,
  toWireIntentRequest,
} from './wire'

const MAX_U256 =
  '115792089237316195423570985008687907853269984665640564039457584007913129639935'

const call = {
  to: '0x000000000000000000000000000000000000dEaD',
  data: '0xabcd',
} as const

const svmInstruction = {
  programId: 'swigypWHEksbC64pWKwah1WTeh9JXwx8H1rJHLdbQMB',
  accounts: [
    {
      pubkey: '9fTE4gQnweN345EGzy6jnXNFW8VryvZ8QwLZqgBubmMs',
      isSigner: false,
      isWritable: true,
    },
  ],
  data: 'CwBR',
} as const

// Request bodies copied verbatim from orchestrator-v2@59c6892. When they change
// there, copy them again; the failing case names the shape that moved.
const vectors: readonly {
  readonly source: string
  readonly input: OrchestratorV2Intent
  readonly body: unknown
}[] = [
  {
    source: 'src/intents/model.rs tests::body (parses_a_single_evm_leg)',
    input: {
      intentId: 42n,
      quoteId: 'q-1',
      leg: { type: 'evm', chainId: 'eip155:8453', calls: [call] },
    },
    body: {
      intentId: '42',
      quoteId: 'q-1',
      leg: {
        type: 'evm',
        chainId: 'eip155:8453',
        calls: [
          { to: '0x000000000000000000000000000000000000dEaD', data: '0xabcd' },
        ],
      },
    },
  },
  {
    source: 'src/intents/model.rs tests::parses_an_svm_leg',
    input: {
      intentId: 42n,
      quoteId: 'q-1',
      leg: {
        type: 'svm',
        chainId: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp',
        instructions: [
          {
            ...svmInstruction,
            lookupTables: ['Hm9fUgcn7qwDaiNTFiGh6pNtVATgnaRcmK6Bbx6EMZfP'],
          },
        ],
        validUntil: { unixSeconds: 1757326900, slot: '445311441' },
      },
    },
    body: {
      intentId: '42',
      quoteId: 'q-1',
      leg: {
        type: 'svm',
        chainId: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp',
        instructions: [
          {
            programId: 'swigypWHEksbC64pWKwah1WTeh9JXwx8H1rJHLdbQMB',
            accounts: [
              {
                pubkey: '9fTE4gQnweN345EGzy6jnXNFW8VryvZ8QwLZqgBubmMs',
                isSigner: false,
                isWritable: true,
              },
            ],
            data: 'CwBR',
            lookupTables: ['Hm9fUgcn7qwDaiNTFiGh6pNtVATgnaRcmK6Bbx6EMZfP'],
          },
        ],
        validUntil: { unixSeconds: 1757326900, slot: '445311441' },
      },
    },
  },
  {
    source: 'tests/router.rs intent("42")',
    input: {
      intentId: 42n,
      leg: { type: 'evm', chainId: 'eip155:8453', calls: [call] },
    },
    body: {
      intentId: '42',
      leg: {
        type: 'evm',
        chainId: 'eip155:8453',
        calls: [
          { to: '0x000000000000000000000000000000000000dEaD', data: '0xabcd' },
        ],
      },
    },
  },
  {
    source: 'tests/router.rs svm_intent("43")',
    input: {
      intentId: 43n,
      leg: {
        type: 'svm',
        chainId: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp',
        instructions: [svmInstruction],
        validUntil: { unixSeconds: 1757326900 },
      },
    },
    body: {
      intentId: '43',
      leg: {
        type: 'svm',
        chainId: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp',
        instructions: [
          {
            programId: 'swigypWHEksbC64pWKwah1WTeh9JXwx8H1rJHLdbQMB',
            accounts: [
              {
                pubkey: '9fTE4gQnweN345EGzy6jnXNFW8VryvZ8QwLZqgBubmMs',
                isSigner: false,
                isWritable: true,
              },
            ],
            data: 'CwBR',
          },
        ],
        validUntil: { unixSeconds: 1757326900 },
      },
    },
  },
]

describe('orchestrator-v2 wire', () => {
  test.each(vectors)('sends the body of $source', ({ input, body }) => {
    expect(
      JSON.parse(JSON.stringify(toWireIntentRequest(input))),
    ).toStrictEqual(body)
  })

  // The extras of model.rs tests::ignores_unknown_fields, plus dependsOn.
  test('sends nothing beyond the model, so never dependsOn', () => {
    const widened = {
      intentId: 42n,
      extra: 1,
      leg: {
        type: 'evm',
        chainId: 'eip155:8453',
        calls: [{ ...call, value: '1' }],
        dependsOn: [{ type: 'evm', chainId: 'eip155:8453', calls: [call] }],
        extra: { nested: true },
      },
    } as unknown as OrchestratorV2Intent

    expect(toWireIntentRequest(widened)).toStrictEqual({
      intentId: '42',
      leg: { type: 'evm', chainId: 'eip155:8453', calls: [call] },
    })
  })

  test('refuses a leg type the model does not have', () => {
    const tvm = {
      intentId: 5n,
      leg: { type: 'tvm', chainId: 'tron:mainnet', calls: [call] },
    } as unknown as OrchestratorV2Intent

    expect(() => toWireIntentRequest(tvm)).toThrow(TypeError)
  })

  describe('intent id', () => {
    // src/intents/id.rs tests::parses_canonical_decimal and rejects_anything_else.
    test.each([
      ['0', 0n],
      ['123', 123n],
      [MAX_U256, 2n ** 256n - 1n],
    ])('reads %s', (raw, id) => {
      expect(parseIntentId(raw)).toBe(id)
      expect(formatIntentId(id)).toBe(raw)
    })

    test.each([
      '',
      '007',
      '0x7b',
      '1_000',
      '+1',
      '-1',
      ' 1',
      '1.0',
      `${MAX_U256}0`,
      MAX_U256.replace(/5$/, '6'),
    ])('refuses %j', (raw) => {
      expect(parseIntentId(raw)).toBeUndefined()
    })

    test.each([-1n, 2n ** 256n])('refuses to send %s', (id) => {
      expect(() => formatIntentId(id)).toThrow(RangeError)
    })

    test('refuses a non-bigint id', () => {
      expect(() => formatIntentId(42 as unknown as bigint)).toThrow(RangeError)
    })
  })

  describe('response', () => {
    test('reads the 201 body and the folded trace id', () => {
      expect(
        fromWireIntentResponse({ intentId: '42', traceId: 'trace-1' }, 42n),
      ).toStrictEqual({ traceId: 'trace-1', intentId: 42n })
    })

    test.each([{}, { intentId: '042' }, { intentId: 42 }, null])(
      'reads %j as the id that was sent',
      (body) => {
        expect(fromWireIntentResponse(body, 42n)).toStrictEqual({
          traceId: '',
          intentId: 42n,
        })
      },
    )
  })
})
