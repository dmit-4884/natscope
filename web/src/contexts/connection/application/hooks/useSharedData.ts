import { useEffect, useRef } from 'react'
import { focusManager, useQueryClient } from '@tanstack/react-query'
import { mappingKeys } from '@/contexts/mappings'
import { onTabMessage, rereadSharedData } from '@/hooks/sharedData'
import { unshareConnectionDrafts } from '@/stores/drafts/draftStore'
import { forgetConnectionData } from '../connectionData'
import { useConnections } from '../queries/useConnectionList'

/** Keeps the data all tabs share fresh in this one. */
export function useSharedData(): void {
  const queryClient = useQueryClient()

  // Whoever deletes a connection, the messages typed for it stay with the tabs that hold them and go from the browser.
  const { data: connections } = useConnections()
  const known = useRef<string[]>([])
  useEffect(() => {
    if (!connections) return
    const ids = connections.map((c) => c.id)
    known.current.filter((id) => !ids.includes(id)).forEach(unshareConnectionDrafts)
    known.current = ids
  }, [connections])

  useEffect(
    () =>
      onTabMessage((message) => {
        if ('moved' in message) forgetConnectionData(queryClient, message.moved)
        else rereadSharedData(queryClient, message.changed)
      }),
    [queryClient],
  )

  useEffect(
    () =>
      focusManager.subscribe((focused) => {
        // The mappings alone: a return to the tab is no reason to decode every message again.
        if (focused) rereadSharedData(queryClient, ['connections', 'settings', 'templates', 'bookmarks'])
        if (focused) void queryClient.invalidateQueries({ queryKey: mappingKeys.all })
      }),
    [queryClient],
  )
}
