import type { QueryClient } from '@tanstack/react-query'
import { useLiveStatsStore } from '@/contexts/live'
import { clearRequestHistory } from '@/contexts/messages'
import { clearAllMessagesView } from './streamTabState/messagesViewStore'
import { clearAllPublishDrafts } from './streamTabState/publishDraftStore'
import { clearAllConsumerEditor } from './streamTabState/consumerEditorStore'
import { clearAllConfigEditor } from './streamTabState/configEditorStore'
import { clearAllRequestDrafts } from './requestDraftStore'
import { clearAllSubscribeDrafts } from './subscribeDraftStore'

/**
 * Forgets what came from the connection: open messages, requests with their replies, and edits of configurations read
 * through it. Call it when the connection may reach another server or account from now on. Messages the user writes stay.
 */
export function forgetConnectionData(queryClient: QueryClient): void {
  useLiveStatsStore.getState().setStats(null)
  clearAllMessagesView()
  clearAllConsumerEditor()
  clearAllConfigEditor()
  clearRequestHistory(queryClient)
}

/** Ends the work with a connection, drafts included. Preferences and the templates on the server stay. */
export function endSession(queryClient: QueryClient): void {
  forgetConnectionData(queryClient)
  clearAllPublishDrafts()
  clearAllRequestDrafts()
  clearAllSubscribeDrafts()
}
