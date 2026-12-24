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
  selectedMessage: SelectedMessage | null
  /** Undefined until the message list of this stream mounts. */
  navQuery?: NavQuery
  mode?: 'history' | 'realtime'
  limit?: number
  filters?: FilterValues
}

const object = <T extends object>() => z.custom<T>((value) => typeof value === 'object' && value !== null)

/** The open message and the filters of a stream. Each tab looks at its own. */
const store = createDraftStore<MessagesView>({
  name: 'messages',
  empty: { selectedMessage: null },
  schema: z.object({
    selectedMessage: object<SelectedMessage>().nullable(),
    navQuery: object<NavQuery>().optional(),
    mode: z.enum(['history', 'realtime']).optional(),
    limit: z.number().optional(),
    filters: object<FilterValues>().optional(),
  }),
  tabOnly: true,
  // The address names the open message, so a large one is read again.
  shrink: (view) => ({ ...view, selectedMessage: null, navQuery: undefined }),
})

export function useMessagesView(scope: StreamScope) {
  const [{ value }, patch] = store.useDraft(scope)
  return [value, patch] as const
}

export function setNavQuery(scope: StreamScope, navQuery: NavQuery): void {
  store.patch(scope, { navQuery })
}

/** Closes the messages opened through a connection. How the user looks at its streams stays: the mode, the filters. */
export function closeOpenMessages(connectionId: string): void {
  store.patchConnection(connectionId, { selectedMessage: null })
}
