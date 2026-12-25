import type { Mutation } from '@tanstack/react-query'

/**
 * Whether the shared handler tells the user that a mutation failed. It does for a mutation with `meta.action`, whatever its
 * own `onError` does besides; an `onError` without one says it in its own words.
 */
export function shouldToastMutationError({ meta, options }: Mutation<unknown, unknown, unknown, unknown>): boolean {
  if (meta?.silent) return false
  return !!meta?.action || !options.onError
}
