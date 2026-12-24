import { useCallback, useSyncExternalStore } from 'react'
import type { ZodType } from 'zod'
import { localStore, tabStore } from '@/utils/safeStorage'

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
  /** False once the browser had no room for it: the draft is on the screen only. */
  kept: boolean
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

const serialize = (value: unknown, editedAt: number | null) => `${editedAt ?? 0}:${JSON.stringify(value)}`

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

function drop(keyPrefix: string) {
  for (const key of drafts.keys()) if (key.startsWith(keyPrefix)) drafts.delete(key)
  for (const store of [tabStore, localStore]) {
    for (const key of store.keys()) if (key.startsWith(keyPrefix)) store.remove(key)
  }
  listeners.forEach((listener) => listener())
}

const names = new Set<string>()

const connectionPrefix = (name: string, connectionId: string) => `${PREFIX}:${name}:${encodeURIComponent(connectionId)}:`

/** Removes every draft of a connection that is gone. */
export function dropConnectionDrafts(connectionId: string): void {
  names.forEach((name) => drop(connectionPrefix(name, connectionId)))
}

/**
 * Drafts of one kind. A tab works on its own copy, which survives a reload; a new tab starts from the copy saved last by
 * any of them. Every draft is an entry of its own, so one the browser has no room for does not take others along.
 */
export function createDraftStore<T extends object>({ name, empty, schema, tabOnly = false, shrink }: DraftStoreOptions<T>) {
  names.add(name)
  const keyOf = (scope: DraftScope) => connectionPrefix(name, scope.connectionId) + encodeURIComponent(scope.streamName ?? '')

  const parse = (raw: string | null): Draft<T> | null => {
    if (raw === null) return null
    try {
      const saved = schema.safeParse({ ...empty, ...(JSON.parse(raw.slice(raw.indexOf(':') + 1)) as object) })
      return saved.success ? { value: saved.data, editedAt: editedAtOf(raw) || null, kept: true } : null
    } catch {
      return null
    }
  }

  const read = (key: string): Draft<T> => {
    const known = drafts.get(key) as Draft<T> | undefined
    if (known) return known
    let draft = parse(tabStore.get(key))
    if (!draft) {
      draft = (tabOnly ? null : parse(localStore.get(key))) ?? { value: empty, editedAt: null, kept: true }
      // From here on the draft is this tab's, whatever the other tabs save.
      if (!tabOnly) tabStore.set(key, serialize(draft.value, draft.editedAt))
    }
    drafts.set(key, draft)
    return draft
  }

  /** Whether the storage took the text. It holds no older draft in place of one it has no room for. */
  const store = (storage: typeof tabStore, key: string, raw: string): boolean => {
    if (storage.set(key, raw)) return true
    storage.remove(key)
    return false
  }

  const write = (key: string, value: T) => {
    const editedAt = Date.now()
    const raw = serialize(value, editedAt)
    const inTab = store(tabStore, key, raw)
    const shared = !tabOnly && store(localStore, key, raw)
    const kept = inTab || shared
    if (!kept && shrink) store(tabStore, key, serialize(shrink(value), editedAt))
    put(key, { value, editedAt, kept })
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
      put(key, { value: empty, editedAt: null, kept: true })
    },

    dropConnection: (connectionId: string) => drop(connectionPrefix(name, connectionId)),
  }
}
