import { changedFields } from '@/utils/changedFields'
import { stableJson } from '@/utils/stableJson'
import { toast } from '@/utils/toast'

interface Edit<T extends object> {
  /** What the edit started from. */
  base: T
  next: T
  /** Reads the item as it is stored now; undefined when it is gone. */
  read: () => Promise<T | undefined>
  /** Gets the changed fields alone, so what somebody else did to the others stays. */
  write: (patch: Partial<T>) => Promise<unknown>
  /** What the user calls each field. */
  names: Record<keyof T, string>
  /** What is edited, such as `mapping`. */
  item: string
  /** The user has seen that somebody changed the same fields and saves all the same. */
  overwrites: boolean
  onOverwrite: () => void
}

/**
 * Saves an edit of an item that has no version to check it against. False when nothing was written, because somebody else
 * changed one of the same fields meanwhile; the notice then offers to overwrite that.
 */
export async function saveEdit<T extends object>({ base, next, read, write, names, item, overwrites, onOverwrite }: Edit<T>): Promise<boolean> {
  const patch = changedFields(base, next)
  const fields = Object.keys(patch) as (keyof T)[]
  if (fields.length === 0) return true
  const current = overwrites ? undefined : await read()
  const theirs = current ? fields.filter((field) => stableJson(current[field]) !== stableJson(base[field])) : []
  if (theirs.length > 0) {
    toast.warning(`Somebody changed the ${theirs.map((field) => names[field]).join(' and the ')} of this ${item} since you opened it.`, {
      action: { label: 'Save mine', onClick: onOverwrite },
    })
    return false
  }
  await write(patch)
  return true
}
