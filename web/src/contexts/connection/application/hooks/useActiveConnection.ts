import { useMemo } from 'react'
import { useLocation } from 'react-router-dom'
import type { SavedConnection } from '@/api/connections'
import { connectionIdOf, connectionPaths, settingsPaths, type ConnectionPaths, type SettingsPaths } from '@/utils/paths'
import { useConnections } from '../queries/useConnectionList'

/** The connection of this tab: the one in the address. */
export function useConnectionId(): string | null {
  return connectionIdOf(useLocation().pathname)
}

/** The addresses of the pages of this tab's connection. */
export function useConnectionPaths(): ConnectionPaths {
  const connectionId = useConnectionId() ?? ''
  return useMemo(() => connectionPaths(connectionId), [connectionId])
}

/** The addresses of the settings, opened from this tab's connection or from the start screen. */
export function useSettingsPaths(): SettingsPaths {
  const connectionId = useConnectionId()
  return useMemo(() => settingsPaths(connectionId), [connectionId])
}

export interface ActiveConnection {
  connectionId: string | null
  /** The saved connection; null until the list is there and for an id that is not on it. */
  connection: SavedConnection | null
  /** The list is there and has no such connection. */
  isMissing: boolean
  /** The list did not load. Stays true while it is tried again, for the page not to come and go. */
  isListFailed: boolean
  error: Error | null
  refetch: () => void
}

export function useActiveConnection(): ActiveConnection {
  const connectionId = useConnectionId()
  const { data, error, errorUpdateCount, refetch } = useConnections()
  const connection = data?.find((c) => c.id === connectionId) ?? null
  return {
    connectionId,
    connection,
    isMissing: connectionId !== null && data !== undefined && connection === null,
    isListFailed: data === undefined && errorUpdateCount > 0,
    error: data ? null : error,
    refetch: () => void refetch(),
  }
}
