import type { QueryClient, QueryKey } from '@tanstack/react-query'
import { invalidateDecodedValues } from './invalidateDecodedValues'

/**
 * What natscope itself stores and every tab shows. A tab that changes some of it calls `sharedDataChanged`, and all tabs
 * read it again; a tab somebody returns to reads it anyway, as another browser or an API client may have changed it.
 */
const SHARED = {
  connections: [['connections']],
  settings: [['settings']],
  mappings: [['mappings']],
  templates: [['templates']],
  bookmarks: [['bookmarks']],
  /** The proto sources without their schemas. */
  sources: [['protoSources', 'sources'], ['protoSources', 'source']],
  schemas: [['protoSources'], ['proto'], ['mappings']],
} satisfies Record<string, QueryKey[]>

export type SharedData = keyof typeof SHARED | 'everything'

export type TabMessage =
  | { changed: SharedData[] }
  /** The connection leads to another server or account now. */
  | { moved: string }

/** Mappings and schemas decide how the server decodes a payload. */
const DECODES: SharedData[] = ['mappings', 'schemas']

let channel: BroadcastChannel | null | undefined

/** Null in a browser that forbids the channel along with the storage. */
function tabs(): BroadcastChannel | null {
  if (channel === undefined) {
    try {
      channel = new BroadcastChannel('natscope')
    } catch {
      channel = null
    }
  }
  return channel
}

/** Tells the other tabs. */
export function tellTabs(message: TabMessage): void {
  tabs()?.postMessage(message)
}

export function onTabMessage(listener: (message: TabMessage) => void): () => void {
  const receive = (event: MessageEvent<TabMessage>) => listener(event.data)
  tabs()?.addEventListener('message', receive)
  return () => tabs()?.removeEventListener('message', receive)
}

export function rereadSharedData(queryClient: QueryClient, data: SharedData[]): void {
  if (data.includes('everything')) {
    void queryClient.invalidateQueries()
    return
  }
  const keys = data.flatMap((kind) => SHARED[kind as keyof typeof SHARED])
  for (const queryKey of keys) void queryClient.invalidateQueries({ queryKey })
  if (data.some((kind) => DECODES.includes(kind))) invalidateDecodedValues(queryClient)
}

/** Call it after a change of the named data went through. */
export function sharedDataChanged(queryClient: QueryClient, ...data: SharedData[]): void {
  rereadSharedData(queryClient, data)
  tellTabs({ changed: data })
}
