import { connectionIdOf, connectionPaths } from '@/utils/paths'
import { localStore, tabStore } from '@/utils/safeStorage'

const TAB_PAGE_KEY = 'natscope:tab-page'
const LAST_CONNECTION_KEY = 'natscope:last-connection'

/** Fallback for a browser that keeps nothing: the settings still know the way back. */
let page: string | null = null

/** Notes the connection page the tab shows, for the way back from the settings and for the next visit of `/`. */
export function rememberTabPage(path: string): void {
  page = path
  tabStore.set(TAB_PAGE_KEY, path)
  const connectionId = connectionIdOf(path)
  if (connectionId) localStore.set(LAST_CONNECTION_KEY, connectionId)
}

/**
 * The page a tab goes back to from an address that shows none of a connection: the one it was on or, in a tab opened on
 * that address, the streams of the connection in it. Null when the tab has no connection.
 */
export function tabPage(connectionId: string | null): string | null {
  page ??= tabStore.get(TAB_PAGE_KEY)
  if (page && (connectionId === null || connectionIdOf(page) === connectionId)) return page
  return connectionId && connectionPaths(connectionId).streams
}

/** The connection used last in any tab. */
export function lastConnectionId(): string | null {
  return localStore.get(LAST_CONNECTION_KEY)
}

/** The tab leaves its connection, and `/` offers the list unless another tab moved on to another connection. */
export function leaveConnection(connectionId: string): void {
  page = null
  tabStore.remove(TAB_PAGE_KEY)
  if (lastConnectionId() === connectionId) localStore.remove(LAST_CONNECTION_KEY)
}
