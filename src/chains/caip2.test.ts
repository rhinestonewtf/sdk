import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import { toEvmChainReference } from './caip2'

const nonEvmIds = [728126428, 792703809, 792703810]

describe('toEvmChainReference', () => {
  test.each(nonEvmIds)('refuses the non-EVM alias %i', (id) => {
    expect(() => toEvmChainReference(id)).toThrow('not EVM-compatible')
  })

  test.each([-1, 1.5, Number.MAX_SAFE_INTEGER + 1])(
    'rejects invalid chain id %s',
    (id) => {
      expect(() => toEvmChainReference(id)).toThrow('Invalid chain id')
    },
  )

  test('preserves non-negative EVM chain ids in CAIP-2 form', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: Number.MAX_SAFE_INTEGER }),
        (id) => {
          fc.pre(!nonEvmIds.includes(id))
          expect(toEvmChainReference(id)).toEqual({
            kind: 'evm',
            id,
            caip2: `eip155:${id}`,
          })
        },
      ),
    )
  })
})
