import fc from 'fast-check'
import { base } from 'viem/chains'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { accountA } from '../../test/consts'
import persistedClaims from '../../test/utils/persisted-claim-sessions.json'
import { captureLegacySdkConfig } from '../config/legacy'
import { resolveSdkConfig } from '../config/resolve'
import { RhinestoneSDK } from '../index'
import { getSessionData } from '../modules/validators/smart-sessions/digest'
import { resolveSessionData } from '../modules/validators/smart-sessions/resolve'
import type { Session } from '../modules/validators/smart-sessions/types'
import { toSession, validateSession } from '../smart-sessions/index'

const auth = { mode: 'apiKey' as const, apiKey: 'offline' }
const owners = { type: 'ecdsa' as const, accounts: [accountA] }
const definition = { chain: base, owners }
afterEach(() => vi.restoreAllMocks())

describe('removed inputs fail before effects', () => {
  test('rejects every auth whose mode is not apiKey before callbacks or fetching', () => {
    const fetch = vi.spyOn(globalThis, 'fetch')
    const accessToken = vi.fn(async () => 'token')
    const mode = fc.anything().filter((value) => value !== 'apiKey')
    const withMode = fc.record(
      { mode, accessToken: fc.constant(accessToken), apiKey: fc.string() },
      { requiredKeys: ['mode', 'accessToken'] },
    )
    const other = fc
      .anything()
      .filter(
        (value) =>
          Boolean(value) &&
          !(
            typeof value === 'object' &&
            'mode' in (value as object) &&
            (value as { mode: unknown }).mode === 'apiKey'
          ),
      )
    fc.assert(
      fc.property(fc.oneof(withMode, other), (auth) => {
        expect(() => Reflect.construct(RhinestoneSDK, [{ auth }])).toThrow(
          /Unsupported auth mode.*apiKey/,
        )
      }),
    )
    expect(accessToken).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
  })

  test.each(['old', '', undefined])(
    'rejects top-level apiKey=%s beside nested auth',
    (apiKey) => {
      const fetch = vi.spyOn(globalThis, 'fetch')
      const widened = { apiKey, auth }
      expect(() => new RhinestoneSDK(widened)).toThrow(
        /Top-level `apiKey` was removed/,
      )
      expect(() => resolveSdkConfig(widened)).toThrow(
        /Top-level `apiKey` was removed/,
      )
      expect(() => captureLegacySdkConfig(widened, {})).toThrow(
        /Top-level `apiKey` was removed/,
      )
      expect(fetch).not.toHaveBeenCalled()
    },
  )

  test.each([undefined, [], [{ type: 'permit2' }]])(
    'rejects present claimPolicies=%j on every definition entrypoint',
    (claimPolicies) => {
      const fetch = vi.spyOn(globalThis, 'fetch')
      const sign = vi.spyOn(accountA, 'signTypedData')
      const widened = { ...definition, claimPolicies }
      expect(() => toSession(widened)).toThrow(/claimPolicies.*was removed/)
      expect(() => resolveSessionData(widened)).toThrow(
        /claimPolicies.*was removed/,
      )
      expect(validateSession(widened).refusals[0].code).toBe(
        'REMOVED_CLAIM_POLICIES_INPUT',
      )
      expect(fetch).not.toHaveBeenCalled()
      expect(sign).not.toHaveBeenCalled()
    },
  )

  test('inherited removed keys reject too', () => {
    const widened = Object.assign(
      Object.create({ claimPolicies: undefined }),
      definition,
    )
    expect(() => toSession(widened)).toThrow(/was removed/)
    expect(
      () =>
        new RhinestoneSDK(
          Object.assign(Object.create({ apiKey: undefined }), { auth }),
        ),
    ).toThrow(/was removed/)
  })

  test('new standard permits keep compiled metadata and persisted artifacts keep encoding', () => {
    const fresh = toSession({
      ...definition,
      crossChainPermits: [
        {
          settlementLayers: ['ACROSS'],
          from: {
            chain: base,
            token: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
          },
        },
      ],
    })
    expect(fresh.claimPolicies).toHaveLength(1)
    expect(getSessionData(fresh).claimPolicies).toEqual([])
    const restored = {
      ...persistedClaims.claimPolicies,
      ...definition,
    } as unknown as Session
    expect(restored.claimPolicies).toHaveLength(1)
    expect(
      getSessionData(restored).erc7739Policies.erc1271Policies[0].initData,
    ).toBe(restored.erc7739Policies.erc1271Policies[0].initData)
    expect(() => toSession(restored as never)).toThrow(
      /pass that Session directly/,
    )
  })
})
