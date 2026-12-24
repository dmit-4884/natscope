import { useMemo } from 'react'
import { useLocation } from 'react-router-dom'
import type { SavedConnection } from '@/api/connections'
import { connectionIdOf, connectionPaths, isSettingsPath, type ConnectionPaths } from '@/utils/paths'
import { useConnections } from '../queries/useConnectionList'
import { tabPage } from '../tabPage'

/** The connection of this tab: the one in the address or, on a settings page, the one the tab goes back to. */
export function useConnectionId(): string | null {
  const { pathname } = useLocation()
  return connectionIdOf(isSettingsPath(pathname) ? (tabPage() ?? '') : pathname)
}

/** The addresses of the pages of this tab's connection. */
export function useConnectionPaths(): ConnectionPaths {
  const connectionId = useConnectionId() ?? ''
  return useMemo(() => connectionPaths(connectionId), [connectionId])
}

export interface ActiveConnection {
  connectionId: string | null
  /** The saved connection; null until the list is there and for an id that is not on it. */
  connection: SavedConnection | null
  /** The list is there and has no such connection. */
  isMissing: boolean
  /** Why the list is not there. */
  error: Error | null
  refetch: () => void
}

export function useActiveConnection(): ActiveConnection {
  const connectionId = useConnectionId()
  const { data, error, refetch } = useConnections()
  const connection = data?.find((c) => c.id === connectionId) ?? null
  return {
    connectionId,
    connection,
    isMissing: connectionId !== null && data !== undefined && connection === null,
    error: data ? null : error,
    refetch: () => void refetch(),
  }
}
