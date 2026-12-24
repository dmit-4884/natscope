import { matchSubject } from '@/shared/domain/subjectMatch'
import type { KVKeyList, KVKeysQuery, KVOperation } from '@/types/management'

export interface KeyChange {
  key: string
  operation: KVOperation
}

const isPattern = (text: string) => /[*>]/.test(text)

const isValidPattern = (text: string) => {
  const tokens = text.split('.')
  return tokens.every((token, i) => token !== '' && (!isPattern(token) || token === '*' || (token === '>' && i === tokens.length - 1)))
}

/** What the text of the search asks for: a NATS pattern, or a part of the name. Null for a pattern NATS does not know. */
export function parseKeySearch(text: string): Pick<KVKeysQuery, 'filter' | 'contains'> | null {
  const trimmed = text.trim()
  if (!isPattern(trimmed)) return { filter: '', contains: trimmed }
  return isValidPattern(trimmed) ? { filter: trimmed, contains: '' } : null
}

export function matchesKeySearch(name: string, { filter, contains }: Pick<KVKeysQuery, 'filter' | 'contains'>): boolean {
  return (!filter || matchSubject(name, filter)) && name.toLowerCase().includes(contains.toLowerCase())
}

/** Where a name is in a sorted list, or where it belongs. */
function placeOf(keys: KVKeyList['keys'], name: string): number {
  let low = 0
  let high = keys.length
  while (low < high) {
    const middle = (low + high) >> 1
    if (keys[middle].name < name) low = middle + 1
    else high = middle
  }
  return low
}

/** The list after some changes of keys; `isExact` is false when they leave its total in doubt. */
export function changeList(list: KVKeyList, query: KVKeysQuery, changes: KeyChange[]): { list: KVKeyList; isExact: boolean } {
  const keys = [...list.keys]
  let { total } = list
  let isChanged = false
  let isExact = true
  for (const { key: name, operation } of changes) {
    if (!matchesKeySearch(name, query)) continue
    const at = placeOf(keys, name)
    const listed = keys[at]?.name === name
    const isShown = operation === 'put' || query.deleted
    if (listed ? keys[at].operation === operation : !isShown && (at < keys.length || total === keys.length)) continue
    if (!listed && at === keys.length && total > keys.length) {
      // Among the keys that are not loaded, and so either new or known.
      isExact = false
      continue
    }
    isChanged = true
    keys.splice(at, listed ? 1 : 0, ...(isShown ? [{ name, operation }] : []))
    total += Number(isShown) - Number(listed)
  }
  return { list: isChanged ? { ...list, keys: keys.slice(0, query.limit), total } : list, isExact }
}
