import { useCallback, useSyncExternalStore } from 'react'
import { z } from 'zod'
import type { FilterValues, SelectedMessage } from '@/types/messages'
import { createDraftStore, type StreamScope } from './draftStore'

/** The query the message list shows, for the arrow keys to step through the same messages. */
export interface NavQuery {
  subjectFilter?: string
  sequences?: number[]
  direction: 'backward' | 'forward'
}

interface MessagesView {
  mode?: 'history' | 'realtime'
  limit?: number
  filters?: FilterValues
  /** The display rate chosen for the live view of this stream. */
  displayRate?: number
}

/** How the user looks at a stream. Each tab looks at its own. */
const store = createDraftStore<MessagesView>({
  name: 'messages',
  empty: {},
  schema: z.object({
    mode: z.enum(['history', 'realtime']).optional(),
    limit: z.number().optional(),
    filters: z.custom<FilterValues>((value) => typeof value === 'object' && value !== null).optional(),
    displayRate: z.number().optional(),
  }),
  tabOnly: true,
})

export function useMessagesView(scope: StreamScope) {
  const [{ value }, patch] = store.useDraft(scope)
  return [value, patch] as const
}

/**
 * What is open in a stream. It is a copy of what the server said, so it does not outlive the page: after a reload the
 * address names the message, and the server is asked again.
 */
interface OpenMessage {
  message: SelectedMessage | null
  /** Undefined until the message list of this stream mounts. */
  navQuery?: NavQuery
}

const NOTHING: OpenMessage = { message: null }
const open = new Map<string, { connectionId: string; view: OpenMessage }>()
const listeners = new Set<() => void>()

const keyOf = ({ connectionId, streamName }: StreamScope) => JSON.stringify([connectionId, streamName])

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

function patchOpen(scope: StreamScope, change: Partial<OpenMessage>): void {
  const key = keyOf(scope)
  open.set(key, { connectionId: scope.connectionId, view: { ...(open.get(key)?.view ?? NOTHING), ...change } })
  listeners.forEach((listener) => listener())
}

export const openMessage = (scope: StreamScope, message: SelectedMessage | null) => patchOpen(scope, { message })

export const setNavQuery = (scope: StreamScope, navQuery: NavQuery) => patchOpen(scope, { navQuery })

export function useOpenMessage(scope: StreamScope) {
  const { connectionId, streamName } = scope
  const view = useSyncExternalStore(subscribe, () => open.get(keyOf({ connectionId, streamName }))?.view ?? NOTHING)
  const select = useCallback((message: SelectedMessage | null) => openMessage({ connectionId, streamName }, message), [connectionId, streamName])
  return { selected: view.message, navQuery: view.navQuery, select }
}

/** Closes the messages opened through a connection. How the user looks at its streams stays: the mode, the filters. */
export function closeOpenMessages(connectionId: string): void {
  for (const [key, entry] of open) {
    if (entry.connectionId === connectionId) open.set(key, { ...entry, view: { ...entry.view, message: null } })
  }
  listeners.forEach((listener) => listener())
}
