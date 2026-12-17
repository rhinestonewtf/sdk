import { describe, expect, test } from 'vitest'
import {
  type ArchitectureGraph,
  analyzeArchitecture,
  type DependencyEdge,
} from './check'

function graph(edges: readonly DependencyEdge[]): ArchitectureGraph {
  const files = [...new Set(edges.flatMap(({ from, to }) => [from, to]))]
  return {
    files,
    edges,
    sourceText: Object.fromEntries(files.map((file) => [file, ''])),
  }
}

describe('architecture rules', () => {
  test('rejects domain imports of concrete clients', () => {
    const violations = analyzeArchitecture(
      graph([
        {
          from: 'src/signing/execute.ts',
          to: 'src/clients/rpc/client.ts',
          typeOnly: false,
        },
      ]),
    )

    expect(violations.map(({ rule }) => rule)).toContain(
      'concrete-client-boundary',
    )
  })

  test('rejects action imports of the account API', () => {
    const edge = {
      from: 'src/actions/modules.ts',
      to: 'src/api/account.ts',
    }

    expect(
      analyzeArchitecture(graph([{ ...edge, typeOnly: false }])).map(
        ({ rule }) => rule,
      ),
    ).toContain('actions-api')
  })

  test('isolates the execution workflow', () => {
    const rules = (from: string, to: string, typeOnly = false) =>
      analyzeArchitecture(graph([{ from, to, typeOnly }])).map(
        ({ rule }) => rule,
      )

    expect(
      rules('src/signing/plan.ts', 'src/execution/operation.ts'),
    ).toContain('layer-direction')
    expect(
      rules('src/execution/types.ts', 'src/config/account.ts', true),
    ).toEqual([])
    expect(
      rules('src/execution/account.ts', 'src/config/account.ts', true),
    ).toContain('layer-direction')
  })

  test('rejects locale-sensitive ordering and case conversion', () => {
    const file = 'src/modules/validators/ens.ts'
    for (const source of [
      'owners.sort((a, b) => a.localeCompare(b))',
      'address.toLocaleLowerCase()',
      'name.toLocaleUpperCase()',
      'new Intl.Collator()',
    ]) {
      expect(
        analyzeArchitecture({
          files: [file],
          edges: [],
          sourceText: { [file]: source },
        }),
      ).toContainEqual({
        rule: 'no-locale-sensitive-ordering',
        path: [file],
        message:
          'ordering and case conversion must not depend on the host locale',
      })
    }

    expect(
      analyzeArchitecture({
        files: [file],
        edges: [],
        sourceText: { [file]: 'owners.sort(compareHexValues)' },
      }),
    ).toEqual([])
  })

  test('reports a shortest cycle path', () => {
    const violations = analyzeArchitecture(
      graph([
        {
          from: 'src/signing/plan.ts',
          to: 'src/accounts/adapter.ts',
          typeOnly: true,
        },
        {
          from: 'src/accounts/adapter.ts',
          to: 'src/signing/plan.ts',
          typeOnly: true,
        },
        {
          from: 'src/signing/execute.ts',
          to: 'src/signing/plan.ts',
          typeOnly: true,
        },
      ]),
    )

    expect(violations).toContainEqual({
      rule: 'no-cycles',
      path: [
        'src/signing/plan.ts',
        'src/accounts/adapter.ts',
        'src/signing/plan.ts',
      ],
      message: 'rewrite import graph contains a cycle',
    })
  })
})
