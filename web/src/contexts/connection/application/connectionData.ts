import type { QueryClient } from '@tanstack/react-query'
import { getConnections, type SavedConnection } from '@/api/connections'
import { dropStreamFeeds } from '@/contexts/live'
import { clearRequestHistory } from '@/contexts/messages'
import { tellTabs } from '@/hooks/sharedData'
import { CONNECTION_QUERY_PREFIX } from '@/hooks/useConnectionQuery'
import { dropConfigEdits } from '@/stores/drafts/editorDrafts'
import { dropMessagesViews } from '@/stores/drafts/messagesView'
import { connectionKeys } from './queries/connectionKeys'

/**
 * Forgets what this tab read through a connection that may lead to another server or account now: its data, the open
 * messages, the live views, the requests with their replies and the edits of configurations. Messages the user writes stay.
 */
export function forgetConnectionData(queryClient: QueryClient, connectionId: string): void {
  dropMessagesViews(connectionId)
  dropStreamFeeds(connectionId)
  dropConfigEdits(connectionId)
  clearRequestHistory(queryClient, connectionId)
  void queryClient.resetQueries({ queryKey: [CONNECTION_QUERY_PREFIX, connectionId] })
}

/** Call it after an edit that changes where the connection leads. */
export function connectionMoved(queryClient: QueryClient, connectionId: string): void {
  forgetConnectionData(queryClient, connectionId)
  tellTabs({ moved: connectionId })
}

/** Call it after a change of many connections with the list from before it: the ones that lead elsewhere now are forgotten. */
export async function forgetMovedConnections(queryClient: QueryClient, before: SavedConnection[]): Promise<void> {
  const after = await queryClient.fetchQuery({ queryKey: connectionKeys.all, queryFn: getConnections }).catch(() => null)
  for (const old of before) {
    const now = after?.find(({ id }) => id === old.id)
    if (now && destination(now) !== destination(old)) connectionMoved(queryClient, old.id)
  }
}

function destination({ urls, auth, tls, connection }: SavedConnection): string {
  return JSON.stringify([urls, auth, tls, connection])
}
