import { useEffect, useState, useCallback, useMemo } from 'react'
import { useLocation, useNavigate, Outlet } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import {
  clearActiveConnection,
  getActiveConnectionId,
  getStoredConnectionInfo,
  setActiveConnectionId,
  storeActiveConnectionInfo,
  useConnectionValidation,
} from '@/contexts/connection'
import type { SavedConnection } from '@/api/connections'
import { getErrorMessage } from '@/api/errors'
import { clearRequestHistory } from '@/contexts/messages'
import { CONNECTION_QUERY_PREFIX } from '@/hooks/useConnectionQuery'
import { resetAllStores } from '@/stores/resetAllStores'
import { logger } from '@/utils/logger'
import { toast } from '@/utils/toast'
import { safeGetItem } from '@/utils/safeStorage'
import {
  rememberSettingsReturn,
  isSettingsTab,
  SETTINGS_LAST_TAB_KEY,
  type SettingsTab,
} from '@/components/settings/page/settingsNav'
import { SubscribeSessionProvider } from '../subscribe/SubscribeSessionProvider'
import CompactHeader from './CompactHeader'
import Sidebar from './Sidebar'

function getLastSettingsTab(): SettingsTab {
  const v = safeGetItem(SETTINGS_LAST_TAB_KEY)
  return isSettingsTab(v) ? v : 'connections'
}

export type ConnectionSummary = Pick<SavedConnection, 'id' | 'name' | 'urls'>

export interface ConnectionOutletContext {
  connectionId: string
  currentConnection: ConnectionSummary | null
  handleOpenMappings: (subjectPattern?: string) => void
  handleSwitchConnection: (connection: SavedConnection) => void
  handleDisconnect: () => Promise<void> | void
}

export default function ConnectedLayout() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()

  const location = useLocation()

  // Initialize currentConnection from localStorage for instant display
  const [currentConnection, setCurrentConnection] = useState<ConnectionSummary | null>(() => {
    const stored = getStoredConnectionInfo()
    return stored ? { id: stored.id, name: stored.name, urls: stored.urls } : null
  })

  // connectionId from localStorage (savedConnection.Id)
  const [connectionId, setConnectionId] = useState<string | null>(() =>
    getActiveConnectionId()
  )

  // If no connectionId, redirect to connection selector
  useEffect(() => {
    if (!connectionId) {
      navigate('/', { replace: true })
    }
  }, [connectionId, navigate])

  const dropConnectionQueries = useCallback(async () => {
    // Every connection-scoped query lives under [CONNECTION_QUERY_PREFIX, ...],
    // so cancel+removeQueries on that prefix drops them all; global list stays.
    const filter = { queryKey: [CONNECTION_QUERY_PREFIX] }
    await queryClient.cancelQueries(filter)
    queryClient.removeQueries(filter)
  }, [queryClient])

  const handleDisconnect = useCallback(async () => {
    setCurrentConnection(null)
    setConnectionId(null)
    clearActiveConnection()
    resetAllStores()
    clearRequestHistory(queryClient)
    await dropConnectionQueries()
    navigate('/', { replace: true })
  }, [queryClient, dropConnectionQueries, navigate])

  // Handle invalid connection (lazy connect failed on backend, or it stayed unreachable).
  const handleInvalidConnection = useCallback(async (error: unknown) => {
    logger.warn('Connection is no longer valid, disconnecting...')
    const name = currentConnection?.name
    const detail = getErrorMessage(error)
    const message = name ? `Disconnected from "${name}": ${detail}` : `Disconnected: ${detail}`
    toast.error(message)
    setCurrentConnection(null)
    setConnectionId(null)
    clearActiveConnection()
    await dropConnectionQueries()
    navigate('/', { replace: true, state: { disconnectReason: message } })
  }, [currentConnection?.name, dropConnectionQueries, navigate])

  useConnectionValidation(connectionId, handleInvalidConnection)

  const handleSwitchConnection = useCallback(async (connection: SavedConnection) => {
    if (connectionId) await queryClient.cancelQueries({ queryKey: [CONNECTION_QUERY_PREFIX, connectionId] })
    await navigate('/streams', { flushSync: true })
    resetAllStores()
    clearRequestHistory(queryClient)

    setActiveConnectionId(connection.id)
    storeActiveConnectionInfo(connection)
    setConnectionId(connection.id)
    setCurrentConnection(connection)
  }, [connectionId, queryClient, navigate])

  // When CompactHeader resolves full connection data from lazy-loaded connections
  const handleConnectionResolved = useCallback((connection: SavedConnection) => {
    setCurrentConnection(connection)
    storeActiveConnectionInfo(connection)
  }, [])

  // Remembers where to return via location, plus the last-visited settings
  // tab (localStorage) so reopening drops the user back where they were.
  const openSettings = useCallback((tab?: SettingsTab) => {
    const target = tab ?? getLastSettingsTab()
    rememberSettingsReturn(location.pathname + location.search)
    navigate(`/settings/${target}`)
  }, [location.pathname, location.search, navigate])

  const handleOpenMappings = useCallback((subjectPattern?: string) => {
    rememberSettingsReturn(location.pathname + location.search)
    const query = subjectPattern ? `?subject=${encodeURIComponent(subjectPattern)}` : ''
    navigate(`/settings/mappings${query}`)
  }, [location.pathname, location.search, navigate])

  const outletContext = useMemo<ConnectionOutletContext>(() => ({
    connectionId: connectionId || '',
    currentConnection,
    handleOpenMappings,
    handleSwitchConnection,
    handleDisconnect,
  }), [connectionId, currentConnection, handleOpenMappings, handleSwitchConnection, handleDisconnect])

  if (!connectionId) {
    return null
  }

  const inSettings = location.pathname.startsWith('/settings')

  return (
    <>
      {/* Compact Header */}
      <CompactHeader
        connectionId={connectionId}
        currentConnection={currentConnection}
        onSwitchConnection={handleSwitchConnection}
        onDisconnect={handleDisconnect}
        onOpenConnections={() => openSettings()}
        onConnectionResolved={handleConnectionResolved}
        hasSidebar={!inSettings}
      />

      {/* Main Content Area */}
      <SubscribeSessionProvider connectionId={connectionId}>
        <div className="flex-1 flex overflow-hidden">
          <Sidebar connectionId={connectionId} drawerOnly={inSettings} />

          {/* Main Content */}
          <Outlet context={outletContext} />
        </div>
      </SubscribeSessionProvider>
    </>
  )
}
