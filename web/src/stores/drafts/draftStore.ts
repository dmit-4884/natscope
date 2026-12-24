import { useCallback, useSyncExternalStore } from 'react'
import type { ZodType } from 'zod'
import { parseIntJson, stringifyJson } from '@/utils/json'
import { localStore, tabStore, type SafeStorage } from '@/utils/safeStorage'

const PREFIX = 'natscope:draft'
const KEEP_MS = 30 * 24 * 60 * 60 * 1000

/** What a draft belongs to: a connection, and a stream of it where the draft is about one. */
export interface DraftScope {
  connectionId: string
  streamName?: string
}

export interface StreamScope extends DraftScope {
  streamName: string
}

export interface Draft<T> {
  value: T
  /** When the user changed it last, null for an untouched one. */
  editedAt: number | null
  /** Where a reload finds the whole draft; `nowhere` once the browser had no room for it. */
  savedIn: 'tab' | 'shared' | 'nowhere'
}

export interface DraftStoreOptions<T> {
  name: string
  /** The untouched draft. A saved one lacks what later versions add; it takes that from here. */
  empty: T
  schema: ZodType<T>
  /** The draft stays within its tab: another tab starts with an untouched one. */
  tabOnly?: boolean
  /** What is left to keep of a draft the browser has no room for. */
  shrink?: (value: T) => T
}

const drafts = new Map<string, Draft<unknown>>()
const listeners = new Set<() => void>()

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

function put(key: string, draft: Draft<unknown>) {
  drafts.set(key, draft)
  listeners.forEach((listener) => listener())
}

const serialize = (value: unknown, editedAt: number | null) => `${editedAt ?? 0}:${stringifyJson(value)}`

function editedAtOf(raw: string): number {
  return Number(raw.slice(0, raw.indexOf(':')))
}

/** Removes the drafts nobody touched for a month. */
export function dropOldDrafts(): void {
  for (const key of localStore.keys()) {
    if (!key.startsWith(`${PREFIX}:`)) continue
    const editedAt = editedAtOf(localStore.get(key) ?? '')
    if (!(Date.now() - editedAt < KEEP_MS)) localStore.remove(key)
  }
}

// The tab had room for a part of a draft only, and now another tab saves its own over the whole one.
window.addEventListener('storage', ({ key, newValue }) => {
  const draft = key === null ? undefined : drafts.get(key)
  if (draft?.savedIn === 'shared' && editedAtOf(newValue ?? '') !== draft.editedAt) put(key!, { ...draft, savedIn: 'nowhere' })
})

const isIn = (prefix: string) => (key: string) => key.startsWith(prefix)

function drop(keyPrefix: string) {
  for (const key of drafts.keys()) if (key.startsWith(keyPrefix)) drafts.delete(key)
  for (const store of [tabStore, localStore]) store.keys().filter(isIn(keyPrefix)).forEach(store.remove)
  listeners.forEach((listener) => listener())
}

const names = new Set<string>()

const connectionPrefix = (name: string, connectionId: string) => `${PREFIX}:${name}:${encodeURIComponent(connectionId)}:`

export function dropConnectionDrafts(connectionId: string): void {
  names.forEach((name) => drop(connectionPrefix(name, connectionId)))
}

/** Leaves the drafts of a deleted connection to the tabs that have them open. */
export function unshareConnectionDrafts(connectionId: string): void {
  names.forEach((name) => localStore.keys().filter(isIn(connectionPrefix(name, connectionId))).forEach(localStore.remove))
}

/**
 * Drafts of one kind. A tab works on its own copy, which survives a reload; a new tab starts from the copy saved last by
 * any of them. Every draft is an entry of its own, so one the browser has no room for does not take others along.
 */
export function createDraftStore<T extends object>({ name, empty, schema, tabOnly = false, shrink }: DraftStoreOptions<T>) {
  names.add(name)
  const keyOf = (scope: DraftScope) => connectionPrefix(name, scope.connectionId) + encodeURIComponent(scope.streamName ?? '')

  const parse = (raw: string | null, savedIn: Draft<T>['savedIn']): Draft<T> | null => {
    if (raw === null) return null
    try {
      const saved = schema.safeParse({ ...empty, ...(parseIntJson(raw.slice(raw.indexOf(':') + 1)) as object) })
      return saved.success ? { value: saved.data, editedAt: editedAtOf(raw) || null, savedIn } : null
    } catch {
      return null
    }
  }

  const read = (key: string): Draft<T> => {
    const known = drafts.get(key) as Draft<T> | undefined
    if (known) return known
    const own = tabStore.get(key)
    const shared = tabOnly ? null : localStore.get(key)
    // Of two copies of one edit the longer is the whole one: the tab may have had no room for all of it.
    const cut = own !== null && shared !== null && editedAtOf(own) === editedAtOf(shared) && own.length < shared.length
    let draft = cut ? null : parse(own, 'tab')
    if (!draft) {
      draft = parse(shared, 'shared') ?? { value: empty, editedAt: null, savedIn: 'tab' }
      // From here on the draft is this tab's, whatever the other tabs save.
      if (!tabOnly && !cut && tabStore.set(key, serialize(draft.value, draft.editedAt))) draft.savedIn = 'tab'
    }
    drafts.set(key, draft)
    return draft
  }

  const write = (key: string, value: T) => {
    const editedAt = Date.now()
    const raw = serialize(value, editedAt)
    /** Whether the storage took the draft. It holds no older one in place of one it has no room for. */
    const save = (storage: SafeStorage): boolean => {
      if (storage.set(key, raw)) return true
      storage.remove(key)
      if (shrink) storage.set(key, serialize(shrink(value), editedAt))
      return false
    }
    const inTab = save(tabStore)
    const shared = !tabOnly && save(localStore)
    put(key, { value, editedAt, savedIn: inTab ? 'tab' : shared ? 'shared' : 'nowhere' })
  }

  const patch = (scope: DraftScope, change: Partial<T>) => {
    const key = keyOf(scope)
    write(key, { ...read(key).value, ...change })
  }

  return {
    /** The draft and a patcher whose identity depends on the scope only. */
    useDraft(scope: DraftScope): [Draft<T>, (change: Partial<T>) => void] {
      const { connectionId, streamName } = scope
      const draft = useSyncExternalStore(subscribe, () => read(keyOf({ connectionId, streamName })))
      const update = useCallback((change: Partial<T>) => patch({ connectionId, streamName }, change), [connectionId, streamName])
      return [draft, update]
    },

    get: (scope: DraftScope): T => read(keyOf(scope)).value,

    patch,

    /** Back to an untouched draft, for this tab and for the tabs opened later. */
    clear(scope: DraftScope): void {
      const key = keyOf(scope)
      localStore.remove(key)
      tabStore.set(key, serialize(empty, null))
      put(key, { value: empty, editedAt: null, savedIn: 'tab' })
    },

    /** The drafts of a connection, by the stream they belong to. */
    ofConnection(connectionId: string): { streamName: string; value: T }[] {
      const prefix = connectionPrefix(name, connectionId)
      const keys = new Set([...drafts.keys(), ...tabStore.keys(), ...localStore.keys()].filter(isIn(prefix)))
      return [...keys].map((key) => ({ streamName: decodeURIComponent(key.slice(prefix.length)), value: read(key).value }))
    },

    dropConnection: (connectionId: string) => drop(connectionPrefix(name, connectionId)),

    /** Changes every draft of a connection that this tab has. */
    patchConnection(connectionId: string, change: Partial<T>): void {
      const prefix = connectionPrefix(name, connectionId)
      const keys = new Set([...drafts.keys(), ...tabStore.keys()].filter((key) => key.startsWith(prefix)))
      for (const key of keys) write(key, { ...read(key).value, ...change })
    },
  }
}
