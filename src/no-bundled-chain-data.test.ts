/// <reference types="vite/client" />
import { describe, expect, test } from 'vitest'

// Adding a chain must not require publishing a new SDK.
const sources: Record<string, string> = {
  ...import.meta.glob('./**/*.ts', {
    query: '?raw',
    import: 'default',
    eager: true,
  }),
  ...import.meta.glob('../test/**/*.ts', {
    query: '?raw',
    import: 'default',
    eager: true,
  }),
}

describe('no bundled chain-data dependency', () => {
  test('nothing in src/ or test/ imports @rhinestone/shared-configs', () => {
    const offenders = Object.entries(sources)
      // Exclude this guard file itself (it names the package in the matcher).
      .filter(([path]) => !path.endsWith('no-bundled-chain-data.test.ts'))
      // Exclude generated build output (gitignored; absent in CI).
      .filter(([path]) => !path.includes('/dist/'))
      .filter(([, src]) =>
        /\bfrom\s+['"]@rhinestone\/shared-configs['"]/.test(src),
      )
      .map(([path]) => path)

    expect(offenders).toEqual([])
  })
})
