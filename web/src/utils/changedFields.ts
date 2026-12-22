import { stableJson } from './stableJson'

/** The fields of `next` with another value than in `base`; a field `next` lacks is left out. */
export function changedFields<T extends object>(base: T, next: T): Partial<T> {
  const changed = Object.entries(next).filter(
    ([key, value]) => value !== undefined && stableJson(value) !== stableJson((base as Record<string, unknown>)[key]),
  )
  return Object.fromEntries(changed) as Partial<T>
}
