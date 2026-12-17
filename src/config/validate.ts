import { OwnersFieldRequiredError } from '../accounts/error'
import { InvalidAccountConfigError } from '../errors/capability'
import type { ResolvedAccountConfig } from './resolved'

export function record(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new InvalidAccountConfigError(`${label} must be an object`)
  }
  return value as Record<string, unknown>
}

export function exactKeys(
  value: Record<string, unknown>,
  allowed: readonly string[],
  label: string,
): void {
  const unknown = Object.keys(value).find((key) => !allowed.includes(key))
  if (unknown !== undefined) {
    throw new InvalidAccountConfigError(`unknown ${label} field \`${unknown}\``)
  }
}

export function assertAccountOwnersConfigured(
  config: ResolvedAccountConfig,
): void {
  if (config.account.kind !== 'eoa' && !config.owners) {
    throw new OwnersFieldRequiredError()
  }
}
