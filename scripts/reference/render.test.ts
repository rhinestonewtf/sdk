import { describe, expect, it } from 'vitest'
import { manifest, type Node, type SymbolEntry } from './manifest'
import { createRenderer } from './render'

const renderer = createRenderer({ nameToPage: new Map() })
const ref = (name: string) => ({ type: 'reference', name })
const promise = (type: unknown) => ({
  ...ref('Promise'),
  typeArguments: [type],
})
const parameter = (name: string, optional = false) => ({
  name,
  type: ref('Input'),
  flags: { isOptional: optional },
})
const entry = (
  symbol: string,
  callStyle: SymbolEntry['callStyle'] = 'function',
): SymbolEntry => ({
  kind: 'symbol',
  source: '.',
  symbol,
  callStyle,
})
const comment = (summary: string, example?: string, returns?: string) => ({
  summary: [{ kind: 'text', text: summary }],
  blockTags: [
    ...(example
      ? [
          {
            tag: '@example',
            content: [{ kind: 'code', text: `\`\`\`ts\n${example}\n\`\`\`` }],
          },
        ]
      : []),
    ...(returns
      ? [{ tag: '@returns', content: [{ kind: 'text', text: returns }] }]
      : []),
  ],
})
const leaves = (nodes: Node[]): SymbolEntry[] =>
  nodes.flatMap((node) => (node.kind === 'group' ? leaves(node.items) : [node]))

describe('reference rendering', () => {
  it.each([
    ['single', ref('Call'), '[build(input)]'],
    ['array', { type: 'array', elementType: ref('Call') }, 'build(input)'],
    ['async single', promise(ref('Call')), '[await build(input)]'],
    [
      'async array',
      promise({ type: 'array', elementType: ref('Call') }),
      'await build(input)',
    ],
  ])('wraps %s action results in a UserOperation', (_name, type, calls) => {
    const snippet = renderer.usageSnippet(entry('build', 'action'), {
      type,
      parameters: [parameter('input')],
    })
    expect(snippet).toBe(
      `const prepared = await account.prepareUserOperation({\n  chain,\n  calls: ${calls},\n})`,
    )
  })

  it('preserves the reference pages and applies action policy to wrappers, not recovery helpers', () => {
    const pages = leaves(manifest)
    expect(pages).toHaveLength(65)
    const actions = pages.filter((page) => page.callStyle === 'action')
    expect(actions).toHaveLength(23)
    for (const action of actions) {
      expect(renderer.usageSnippet(action, { type: ref('Call') })).toContain(
        'account.prepareUserOperation',
      )
    }
    const recovery = pages.filter(
      (page) =>
        page.source.includes('recovery') && page.callStyle === 'function',
    )
    expect(recovery).toHaveLength(2)
    for (const helper of recovery) {
      expect(
        renderer.usageSnippet(helper, { type: promise(ref('Call')) }),
      ).not.toContain('prepareUserOperation')
    }
  })

  it('omits defaults and optional tails, preserving positional holes and avoiding shadowing', () => {
    const parameters = [
      { ...parameter('threshold'), defaultValue: '1' },
      parameter('optional', true),
      parameter('result'),
      { ...parameter('tail'), defaultValue: '0' },
    ]
    const sig = { parameters, type: ref('Output') }
    expect(renderer.usageSnippet(entry('read'), sig)).toBe(
      'const output = read(undefined, undefined, result)',
    )
    const page = renderer.renderPage(entry('read'), { signatures: [sig] })
    expect(page).toContain('path="threshold" type="Input">')
    expect(page).toContain('Default: `1`.')
    expect(page).toContain('path="result" type="Input" required>')
    expect(
      renderer.usageSnippet(entry('read'), {
        parameters: parameters.slice(0, 2),
      }),
    ).toBe('read()')
  })

  it('keeps polling inputs and returns correlated even when one signature has no comment', () => {
    const signatures = [
      {
        parameters: [{ name: 'result', type: ref('UserOperationResult') }],
        type: promise(ref('UserOperationReceipt')),
      },
      {
        parameters: [{ name: 'submitted', type: ref('SubmittedExecution') }],
        type: promise(ref('ExecutionReceipt')),
      },
    ]
    const page = renderer.renderPage(
      entry('waitForExecution', 'accountMethod'),
      { signatures },
    )
    const [polled, execution] = page.split('### Execution receipt')
    const [, userOp] = polled.split('### UserOperation receipt')
    expect(userOp).toContain('type="UserOperationResult" required')
    expect(userOp).toContain('type="UserOperationReceipt"')
    expect(execution).toContain('type="SubmittedExecution" required')
    expect(execution).toContain('type="ExecutionReceipt"')
    expect(page.match(/account.waitForExecution\(result\)/g)).toHaveLength(1)
    expect(page).toContain('account.waitForExecution(submitted)')
    expect(page).toContain('const output = await')
  })

  it('preserves every authored example within its own overload', () => {
    const page = renderer.renderPage(entry('read'), {
      signatures: [
        { type: ref('A'), comment: comment('First.', 'const a = read(1)') },
        {
          type: ref('B'),
          comment: {
            ...comment('Second.', 'const b = read(2)'),
            blockTags: [
              ...comment('', 'const b = read(2)').blockTags,
              ...comment('', 'const c = read(3)').blockTags,
            ],
          },
        },
      ],
    })
    expect(page).toContain('const a = read(1)')
    expect(page).toContain('const b = read(2)')
    expect(page).toContain('const c = read(3)')
    expect(page.match(/```ts/g)).toHaveLength(4) // Import plus three examples.
  })

  it('uses class prose and constructor examples with authenticated fallback', () => {
    const ctor = entry('RhinestoneSDK', 'constructor')
    const render = createRenderer({
      nameToPage: new Map(),
      classComment: () => comment('Class prose.'),
    })
    const page = render.renderPage(ctor, {
      kind: 512,
      signatures: [
        {
          comment: comment(
            'Constructor prose.',
            'const sdk = new RhinestoneSDK(config)',
          ),
        },
      ],
    })
    expect(page).toContain('description: "Class prose."')
    expect(page).toContain('const sdk = new RhinestoneSDK(config)')
    expect(renderer.usageSnippet(ctor, undefined)).toContain(
      "auth: { mode: 'apiKey', apiKey }",
    )
  })

  it('renders native-address conditional branches rather than object', () => {
    const native = { ...ref('NativeAddress'), typeArguments: [ref('Vm')] }
    const conditional = {
      type: 'conditional',
      checkType: ref('C'),
      extendsType: ref('Configured'),
      trueType: native,
      falseType: {
        type: 'union',
        types: [native, { type: 'intrinsic', name: 'undefined' }],
      },
    }
    expect(renderer.typeToString(conditional)).toBe(
      'C extends Configured ? NativeAddress<Vm> : NativeAddress<Vm> | undefined',
    )
    const page = renderer.renderPage(
      {
        ...entry('getAddress', 'accountMethod'),
        container: 'RhinestoneAccountBase',
      },
      { signatures: [{ type: conditional }] },
    )
    expect(page).toContain('NativeAddress<Vm>')
    expect(page).toContain('SolanaAddress')
    expect(page).toContain('widened configurations')
  })

  it.each([
    ['ManagedEvmAccount', 'Requires a managed EVM account'],
    ['RhinestoneAccountBase', 'VM-neutral'],
  ] as const)('describes the %s capability', (container, expected) => {
    expect(
      renderer.instanceNote({ ...entry('method', 'accountMethod'), container }),
    ).toContain(expected)
  })
})
