import type {
  Call,
  CallResolveContext,
  LazyCallInput,
  UnresolvedCall,
} from './types'

function isLazyCall<CompatibilityConfig>(
  call: UnresolvedCall<CompatibilityConfig>,
): call is LazyCallInput<CompatibilityConfig> {
  return 'resolve' in call && typeof call.resolve === 'function'
}

export async function resolveCalls<CompatibilityConfig>(
  calls: readonly UnresolvedCall<CompatibilityConfig>[],
  context: CallResolveContext<CompatibilityConfig>,
  validate: (call: Call, index: number) => void = () => {},
): Promise<readonly Call[]> {
  const resolved: Call[] = []
  const add = (call: Call) => {
    validate(call, resolved.length)
    resolved.push(call)
  }
  for (const call of calls) {
    if (!isLazyCall(call)) {
      add(call)
      continue
    }
    const value = await call.resolve(context)
    for (const item of Array.isArray(value) ? value : [value]) add(item)
  }
  return resolved
}
