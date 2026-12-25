import type { QueryClient } from '@tanstack/react-query'
import { getConnections, type SavedConnection } from '@/api/connections'
import { clearRequestHistory } from '@/contexts/messages'
import { tellTabs } from '@/hooks/sharedData'
import { CONNECTION_QUERY_PREFIX } from '@/hooks/useConnectionQuery'
import { dropConfigEdits } from '@/stores/drafts/editorDrafts'
import { closeOpenMessages } from '@/stores/drafts/messagesView'
import { stableJson } from '@/utils/stableJson'
import { serverOf } from '../domain'
import { connectionKeys } from './queries/connectionKeys'

/**
 * Forgets what this tab read through a connection that may lead to another server or account now: its data, the open
 * messages, the requests with their replies and the edits of configurations. Messages the user writes stay, and a live
 * view goes on: it knows by itself whether it finds the same stream there.
 */
export function forgetConnectionData(queryClient: QueryClient, connectionId: string): void {
  closeOpenMessages(connectionId)
  dropConfigEdits(connectionId)
  clearRequestHistory(queryClient, connectionId)
  void queryClient.resetQueries({ queryKey: [CONNECTION_QUERY_PREFIX, connectionId] })
}

/** Call it after an edit that `leadsElsewhere`. */
export function connectionMoved(queryClient: QueryClient, connectionId: string): void {
  forgetConnectionData(queryClient, connectionId)
  tellTabs({ moved: connectionId })
}

/** Call it after a change of many connections with the list from before it: the ones that lead elsewhere now are forgotten. */
export async function forgetMovedConnections(queryClient: QueryClient, before: SavedConnection[]): Promise<void> {
  const after = await queryClient.fetchQuery({ queryKey: connectionKeys.all, queryFn: getConnections }).catch(() => null)
  for (const old of before) {
    const now = after?.find(({ id }) => id === old.id)
    if (now && leadsElsewhere(old, now)) connectionMoved(queryClient, old.id)
  }
}

/** The settings of a connection that tell where it leads, saved or on their way to the server. */
interface Destination {
  urls: string[]
  auth?: object
  tls?: { clientCert?: string; clientKey?: string }
  connection?: { jetstreamDomain?: string; jetstreamApiPrefix?: string }
}

/** Whether a connection with other settings may reach another server, account or JetStream. */
export function leadsElsewhere(before: Destination, after: Destination): boolean {
  return destination(before) !== destination(after)
}

function destination({ urls, auth, tls, connection }: Destination): string {
  return stableJson([
    urls.map(serverOf).sort(),
    auth ?? null,
    [tls?.clientCert, tls?.clientKey, connection?.jetstreamDomain, connection?.jetstreamApiPrefix].map((text) => text || null),
  ])
}
