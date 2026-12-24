import type { QueryClient } from '@tanstack/react-query'
import { clearRequestHistory } from '@/contexts/messages'
import { tellTabs } from '@/hooks/sharedData'
import { CONNECTION_QUERY_PREFIX } from '@/hooks/useConnectionQuery'
import { dropConfigEdits } from '@/stores/drafts/editorDrafts'
import { dropMessagesViews } from '@/stores/drafts/messagesView'

/**
 * Forgets what this tab read through a connection that may lead to another server or account now: its data, the open
 * messages, the requests with their replies and the edits of configurations. Messages the user writes stay.
 */
export function forgetConnectionData(queryClient: QueryClient, connectionId: string): void {
  dropMessagesViews(connectionId)
  dropConfigEdits(connectionId)
  clearRequestHistory(queryClient, connectionId)
  void queryClient.resetQueries({ queryKey: [CONNECTION_QUERY_PREFIX, connectionId] })
}

/** Call it after an edit that changes where the connection leads. */
export function connectionMoved(queryClient: QueryClient, connectionId: string): void {
  forgetConnectionData(queryClient, connectionId)
  tellTabs({ moved: connectionId })
}
