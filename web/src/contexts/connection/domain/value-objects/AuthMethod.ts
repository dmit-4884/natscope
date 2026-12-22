import type { AuthMethod } from '@/api/connections'

const AUTH_METHODS: readonly AuthMethod[] = [
  'none',
  'userpass',
  'token',
  'nkey',
  'credentials',
]

export function isAuthMethod(value: unknown): value is AuthMethod {
  return typeof value === 'string' && (AUTH_METHODS as readonly string[]).includes(value)
}
