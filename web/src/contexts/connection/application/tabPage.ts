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
 * The connection page this tab was on. A tab that starts in the settings takes the last connection used, and holds on to
 * it when another tab moves to the next one.
 */
export function tabPage(): string | null {
  page ??= tabStore.get(TAB_PAGE_KEY)
  if (!page) {
    const last = lastConnectionId()
    if (last) {
      page = connectionPaths(last).streams
      tabStore.set(TAB_PAGE_KEY, page)
    }
  }
  return page
}

export function lastConnectionId(): string | null {
  return localStore.get(LAST_CONNECTION_KEY)
}

/** After this `/` offers the list of connections. */
export function forgetLastConnection(): void {
  page = null
  tabStore.remove(TAB_PAGE_KEY)
  localStore.remove(LAST_CONNECTION_KEY)
}
