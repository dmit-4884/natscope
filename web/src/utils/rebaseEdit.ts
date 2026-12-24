import { stableJson } from './stableJson'

export interface RebasedEdit<T> {
  draft: T
  /** The fields that changed underneath the edit. */
  changed: string[]
  /** Those of them the user changed too, to another value. */
  contested: string[]
  /** The lists, such as subjects, that hold the entries of both. */
  merged: string[]
}

const isTextList = (value: unknown): value is string[] => Array.isArray(value) && value.every((item) => typeof item === 'string')

/** The list of the user with what others added to it and without what they removed. */
function mergeLists(base: string[], mine: string[], theirs: string[]): string[] {
  const added = theirs.filter((item) => !base.includes(item) && !mine.includes(item))
  return [...mine.filter((item) => theirs.includes(item) || !base.includes(item)), ...added]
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
  const merged: string[] = []
  for (const key of new Set([...Object.keys(base), ...Object.keys(draft), ...Object.keys(current)])) {
    const mine = field(draft, key) !== field(base, key)
    if (mine) next[key] = (draft as Record<string, unknown>)[key]
    if (field(current, key) === field(base, key)) continue
    changed.push(key)
    if (!mine || field(draft, key) === field(current, key)) continue
    const [was, wanted, now] = [base, draft, current].map((config) => (config as Record<string, unknown>)[key] ?? [])
    if (isTextList(was) && isTextList(wanted) && isTextList(now)) {
      next[key] = mergeLists(was, wanted, now)
      merged.push(key)
    } else {
      contested.push(key)
    }
  }
  return { draft: next as T, changed, contested, merged }
}
