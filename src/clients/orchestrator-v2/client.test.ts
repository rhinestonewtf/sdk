import { describe, expect, test, vi } from 'vitest'
import { resolveSdkConfig } from '../../config/resolve'
import { version } from '../../package.json'
import { createOrchestratorAuth } from '../orchestrator/auth'
import {
  ConflictError,
  ForbiddenError,
  InternalServerError,
  isConnectionError,
  isRetryable,
  OrchestratorError,
  RateLimitedError,
  UnauthorizedError,
  ValidationError,
} from '../orchestrator/errors'
import type { FetchPort } from '../orchestrator/fetch'
import {
  createConfiguredOrchestratorV2Client,
  createOrchestratorV2Client,
  ORCHESTRATOR_V2_URLS,
} from './client'
import {
  IntentIdConflictError,
  IntentRejectedError,
  IntentSubmissionFailedError,
} from './errors'
import type { OrchestratorV2Intent } from './types'

const intent: OrchestratorV2Intent = {
  intentId: 42n,
  leg: {
    type: 'evm',
    chainId: 'eip155:8453',
    calls: [
      { to: '0x000000000000000000000000000000000000dEaD', data: '0xabcd' },
    ],
  },
}

function created(body: unknown = { intentId: '42' }, init?: ResponseInit) {
  return Response.json(body, { status: 201, ...init })
}

function client(fetch: FetchPort) {
  return createOrchestratorV2Client({
    url: 'https://orchestrator-v2.example',
    auth: createOrchestratorAuth({ kind: 'api-key', apiKey: 'secret' }),
    headers: { 'x-custom': 'value' },
    fetch,
  })
}

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise
  } catch (error) {
    return error
  }
  throw new Error('expected a rejection')
}

describe('orchestrator-v2 client', () => {
  test('posts the intent with edge auth and custom headers, and no API version', async () => {
    const fetch = vi.fn(
      async (_url: string | URL | Request, _init?: RequestInit) =>
        created({ intentId: '42' }, { headers: { 'x-trace-id': 'trace-1' } }),
    )

    const submitted = await client(fetch).submitIntent(intent)

    expect(submitted).toStrictEqual({ traceId: 'trace-1', intentId: 42n })
    expect(fetch).toHaveBeenCalledOnce()
    const [url, init] = fetch.mock.calls[0]!
    expect(url).toBe('https://orchestrator-v2.example/intents')
    expect(init?.method).toBe('POST')
    expect(init?.headers).toStrictEqual({
      'Content-Type': 'application/json',
      'x-sdk-version': version,
      'x-api-key': 'secret',
      'x-custom': 'value',
    })
    expect(JSON.parse(String(init?.body))).toStrictEqual({
      intentId: '42',
      leg: {
        type: 'evm',
        chainId: 'eip155:8453',
        calls: [
          { to: '0x000000000000000000000000000000000000dEaD', data: '0xabcd' },
        ],
      },
    })
  })

  test('sends the bearer token in jwt mode', async () => {
    const accessToken = vi.fn(async () => 'access')
    const fetch = vi.fn(async () => created())
    const jwtClient = createOrchestratorV2Client({
      url: 'https://orchestrator-v2.example/',
      auth: createOrchestratorAuth({ kind: 'jwt', accessToken }),
      fetch,
    })

    await jwtClient.submitIntent(intent)

    expect(fetch).toHaveBeenCalledWith(
      'https://orchestrator-v2.example/intents',
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: 'Bearer access' }),
      }),
    )
    expect(accessToken).toHaveBeenCalledOnce()
  })

  test('refuses an id outside uint256 before asking for a token or sending', async () => {
    const accessToken = vi.fn(async () => 'access')
    const fetch = vi.fn(async () => created())
    const jwtClient = createOrchestratorV2Client({
      url: 'https://orchestrator-v2.example',
      auth: createOrchestratorAuth({ kind: 'jwt', accessToken }),
      fetch,
    })

    await expect(
      jwtClient.submitIntent({ ...intent, intentId: -1n }),
    ).rejects.toThrow(RangeError)
    expect(accessToken).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
  })

  test('lets a transport failure through untyped', async () => {
    const failure = new TypeError('fetch failed', {
      cause: Object.assign(new Error('reset'), { code: 'ECONNRESET' }),
    })
    const error = await rejection(
      client(async () => {
        throw failure
      }).submitIntent(intent),
    )

    expect(error).toBe(failure)
    expect(isConnectionError(error)).toBe(true)
  })

  describe('errors', () => {
    // Codes, statuses and messages from orchestrator-v2@59c6892
    // src/api/error.rs and src/intents/model.rs `IntentViolation`;
    // `invalid_request` carries axum's rejection text.
    test.each([
      {
        status: 400,
        code: 'invalid_request',
        message:
          'Failed to deserialize the JSON body into the target type: intentId: expected a decimal string without leading zeros',
        type: IntentRejectedError,
        base: ValidationError,
        sdkCode: 'VALIDATION_ERROR',
      },
      {
        status: 415,
        code: 'unsupported_media_type',
        message: 'expected Content-Type: application/json',
        type: IntentRejectedError,
        base: ValidationError,
        sdkCode: 'VALIDATION_ERROR',
      },
      {
        status: 422,
        code: 'calls_empty',
        message: 'an evm leg needs at least one call',
        type: IntentRejectedError,
        base: ValidationError,
        sdkCode: 'VALIDATION_ERROR',
      },
      {
        status: 422,
        code: 'instructions_empty',
        message: 'an svm leg needs at least one instruction',
        type: IntentRejectedError,
        base: ValidationError,
        sdkCode: 'VALIDATION_ERROR',
      },
      {
        status: 422,
        code: 'depends_on_not_supported',
        message: 'dependsOn is not supported yet; send a single leg',
        type: IntentRejectedError,
        base: ValidationError,
        sdkCode: 'VALIDATION_ERROR',
      },
      {
        status: 422,
        code: 'unsupported_chain',
        message:
          'chain solana:4uhcVJyU9pJkvQyS88uRDiswHXSCkY3z is not supported',
        type: IntentRejectedError,
        base: ValidationError,
        sdkCode: 'VALIDATION_ERROR',
      },
      {
        status: 409,
        code: 'intent_id_conflict',
        message: 'intent 42 already exists',
        type: IntentIdConflictError,
        base: ConflictError,
        sdkCode: 'CONFLICT',
      },
      {
        status: 500,
        code: 'submission_failed',
        message: 'intent 42 could not be submitted',
        type: IntentSubmissionFailedError,
        base: OrchestratorError,
        sdkCode: 'INTERNAL_ERROR',
      },
      {
        status: 500,
        code: 'internal_error',
        message: 'the intent could not be stored',
        type: InternalServerError,
        base: OrchestratorError,
        sdkCode: 'INTERNAL_ERROR',
      },
    ])(
      'maps $code ($status) to $type.name',
      async ({ status, code, message, type, base, sdkCode }) => {
        const error = await rejection(
          client(async () =>
            Response.json(
              { code, message, details: null },
              { status, headers: { 'x-trace-id': 'trace-1' } },
            ),
          ).submitIntent(intent),
        )

        expect(error).toBeInstanceOf(type)
        expect(error).toBeInstanceOf(base)
        expect(error).toMatchObject({
          code: sdkCode,
          message,
          statusCode: status,
          traceId: 'trace-1',
        })
        if (type === IntentRejectedError) {
          expect((error as IntentRejectedError).reason).toBe(code)
        }
      },
    )

    test('keeps a failed submission out of automatic retries', async () => {
      const respond = (code: string) =>
        rejection(
          client(async () =>
            Response.json(
              { code, message: '', details: null },
              { status: 500 },
            ),
          ).submitIntent(intent),
        )

      expect(isRetryable(await respond('submission_failed'))).toBe(false)
      expect(isRetryable(await respond('internal_error'))).toBe(true)
    })

    test.each([
      { status: 418, body: { code: 'teapot', message: 'short and stout' } },
      { status: 400, body: { code: 'VALIDATION_ERROR', message: 'v1 code' } },
      { status: 502, body: undefined },
    ])(
      'falls back to a generic error for $body.code ($status)',
      async ({ status, body }) => {
        const error = await rejection(
          client(
            async () =>
              new Response(
                body === undefined
                  ? '<html>bad gateway</html>'
                  : JSON.stringify(body),
                { status },
              ),
          ).submitIntent(intent),
        )

        expect(error).toBeInstanceOf(OrchestratorError)
        expect(Object.getPrototypeOf(error)).toBe(OrchestratorError.prototype)
        expect(error).toMatchObject({
          code: 'UNKNOWN',
          statusCode: status,
          traceId: '',
          message:
            body?.message ??
            `orchestrator-v2 request failed with status ${status}`,
        })
      },
    )

    test.each([
      { status: 401, type: UnauthorizedError },
      { status: 403, type: ForbiddenError },
      { status: 429, type: RateLimitedError },
    ])(
      'maps an edge $status without a known code to $type.name',
      async ({ status, type }) => {
        const error = await rejection(
          client(
            async () =>
              new Response(JSON.stringify({ message: 'edge says no' }), {
                status,
                headers: { 'retry-after': '3' },
              }),
          ).submitIntent(intent),
        )

        expect(error).toBeInstanceOf(type)
        expect(error).toMatchObject({
          message: 'edge says no',
          statusCode: status,
        })
        if (error instanceof RateLimitedError) {
          expect(error.retryAfter).toBe('3')
        }
      },
    )
  })

  describe('configured', () => {
    test.each([
      [true, ORCHESTRATOR_V2_URLS.development],
      [false, ORCHESTRATOR_V2_URLS.production],
    ])('useDevContracts %s targets %s', async (useDevContracts, url) => {
      const fetch = vi.fn(async () => created())
      const config = resolveSdkConfig({
        auth: { mode: 'apiKey', apiKey: 'secret' },
        endpointUrl: 'https://v1.orchestrator.example',
        headers: { 'x-custom': 'value' },
        useDevContracts,
      })

      await createConfiguredOrchestratorV2Client(config, fetch).submitIntent(
        intent,
      )

      expect(fetch).toHaveBeenCalledWith(
        `${url}/intents`,
        expect.objectContaining({
          headers: expect.objectContaining({
            'x-api-key': 'secret',
            'x-custom': 'value',
          }),
        }),
      )
    })

    test('defines both environments', () => {
      expect(ORCHESTRATOR_V2_URLS).toStrictEqual({
        development: 'https://dev.v2.orchestrator.rhinestone.dev',
        production: 'https://v2.orchestrator.rhinestone.dev',
      })
    })
  })
})
