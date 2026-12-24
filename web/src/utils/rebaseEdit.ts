import { stableJson } from './stableJson'

export interface RebasedEdit<T> {
  draft: T
  /** The fields that changed underneath the edit. */
  changed: string[]
  /** Those of them the user changed too, to another value. */
  contested: string[]
}

/**
 * Carries an edit over to the configuration as it is now. `base` is what the edit started from: the fields the user
 * changed since then keep the user's value, all others follow `current`.
 */
export function rebaseEdit<T extends object>(base: T, draft: T, current: T): RebasedEdit<T> {
  const field = (config: T, key: string) => stableJson((config as Record<string, unknown>)[key])
  const next = { ...current } as Record<string, unknown>
  const changed: string[] = []
  const contested: string[] = []
  for (const key of new Set([...Object.keys(base), ...Object.keys(draft), ...Object.keys(current)])) {
    const mine = field(draft, key) !== field(base, key)
    if (mine) next[key] = (draft as Record<string, unknown>)[key]
    if (field(current, key) === field(base, key)) continue
    changed.push(key)
    if (mine && field(draft, key) !== field(current, key)) contested.push(key)
  }
  return { draft: next as T, changed, contested }
}
