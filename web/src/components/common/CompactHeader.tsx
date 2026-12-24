import { useState, useRef, useEffect, lazy, Suspense } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { getErrorMessage } from '@/api/errors'
import { getServerInfo } from '@/api/stats'
import {
  tabPage,
  useActiveConnection,
  useConnectionHealth,
  useConnectionPolicy,
  useConnections,
  type ConnectionStatus,
} from '@/contexts/connection'
import { ConnectionBadges } from '@/components/connections/ConnectionBadges'
import { LABEL_STRIPE_CLASSES } from '@/components/connections/labelStyles'
import { CONNECTION_QUERY_PREFIX } from '@/hooks/useConnectionQuery'
import { useDelayedTrue } from '@/hooks/useDelayedTrue'
import { useCompactLayout } from '@/hooks/useMediaQuery'
import { usePreferencesStore } from '@/stores/preferencesStore'
import { useSidebarUiStore } from '@/stores/sidebarUiStore'
import { lastSettingsTab } from '@/components/settings/page/settingsNav'
import { Badge, Button, ChevronDownIcon, LogoIcon, PlusIcon, RefreshIcon } from '@/components/ui'
import ErrorAlert from '@/components/ui/ErrorAlert'
import { isPlainClick } from '@/utils/clicks'
import { connectionPaths, HOME_PATH, isSettingsPath, settingsPaths } from '@/utils/paths'
import { SIDEBAR_PANEL_ID } from './Sidebar'
import Tooltip from './Tooltip'

const ServerInfo = lazy(() => import('../streams/ServerInfo'))

const STATUS_LABELS: Record<ConnectionStatus, string> = {
  connecting: 'Connecting',
  connected: 'Connected',
  reconnecting: 'Reconnecting',
  disconnected: 'Not connected',
}

const STATUS_DOT_CLASSES: Record<ConnectionStatus, string> = {
  connecting: 'bg-amber-500 animate-pulse',
  connected: 'bg-green-500',
  reconnecting: 'bg-amber-500 animate-pulse',
  disconnected: 'bg-red-500',
}

const CONNECTING_DELAY_MS = 300

interface CompactHeaderProps {
  /** False where the page has no docked sidebar; the compact drawer stays available. */
  hasSidebar?: boolean
}

export default function CompactHeader({ hasSidebar = true }: CompactHeaderProps) {
  const [showConnectionDropdown, setShowConnectionDropdown] = useState(false)
  const [showServerInfo, setShowServerInfo] = useState(false)

  const { connectionId: tabConnectionId, connection, isMissing, isListFailed } = useActiveConnection()
  const connectionId = isMissing ? null : tabConnectionId
  const { status: healthStatus, url: connectedUrl, serverVersion, refetch: refetchHealth } = useConnectionHealth(connectionId)
  // Until it is connected, any of the saved servers may be the one.
  const address = connectedUrl ?? connection?.urls.join(', ')
  const status: ConnectionStatus = connectionId ? healthStatus : 'disconnected'
  const slowConnect = useDelayedTrue(status === 'connecting', CONNECTING_DELAY_MS)
  const quietConnect = status === 'connecting' && !slowConnect
  const queryClient = useQueryClient()
  const [isRefreshing, setIsRefreshing] = useState(false)

  const handleRefresh = async () => {
    setIsRefreshing(true)
    try {
      await Promise.all([
        refetchHealth(),
        // Invalidate every connection-scoped cache under the prefix.
        queryClient.invalidateQueries({
          queryKey: [CONNECTION_QUERY_PREFIX, connectionId],
        }),
        queryClient.invalidateQueries({ queryKey: ['mappings'] }),
      ])
    } finally {
      setIsRefreshing(false)
    }
  }

  const {
    data: savedConnections,
    error: connectionsError,
    refetch: refetchConnections,
    isPending: isLoadingConnections,
    isFetching: isFetchingConnections,
  } = useConnections()

  const dropdownRef = useRef<HTMLDivElement>(null)
  const dropdownTriggerRef = useRef<HTMLButtonElement>(null)

  // Close dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setShowConnectionDropdown(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  useEffect(() => {
    if (!showConnectionDropdown) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setShowConnectionDropdown(false)
      dropdownTriggerRef.current?.focus()
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [showConnectionDropdown])

  const prefetchServerInfo = () => {
    if (!connectionId) return
    void queryClient.prefetchQuery({
      queryKey: [CONNECTION_QUERY_PREFIX, connectionId, 'serverInfo'],
      queryFn: ({ signal }) => getServerInfo(connectionId, signal),
    })
  }

  const { pathname } = useLocation()
  /** Where a connection of the menu leads: the one the settings were opened from is still on its page. */
  const pageOf = (id: string) =>
    id === connectionId && isSettingsPath(pathname) ? (tabPage() ?? HOME_PATH) : connectionPaths(id).streams

  const policy = useConnectionPolicy()

  const compact = useCompactLayout()
  const panelCollapsed = usePreferencesStore((s) => s.isPanelCollapsed(SIDEBAR_PANEL_ID))
  const togglePanelCollapsed = usePreferencesStore((s) => s.togglePanelCollapsed)
  const drawerOpen = useSidebarUiStore((s) => s.drawerOpen)
  const setDrawerOpen = useSidebarUiStore((s) => s.setDrawerOpen)
  const sidebarCollapsed = compact ? !drawerOpen : panelCollapsed
  const toggleSidebar = () => (compact ? setDrawerOpen(!drawerOpen) : togglePanelCollapsed(SIDEBAR_PANEL_ID))

  return (
    <header className="relative bg-surface-primary border-b border-border h-12 shrink-0 flex items-center justify-between gap-2 px-2 sm:px-4 text-sm">
      {connection && policy.label && (
        <div aria-hidden="true" className={`absolute inset-x-0 top-0 h-[3px] ${LABEL_STRIPE_CLASSES[policy.label.color]}`} />
      )}
      {/* Left side - Logo and connection */}
      <div className="flex min-w-0 items-center gap-1.5 sm:gap-3">
        {connectionId && (hasSidebar || compact) && (
          <Tooltip content={sidebarCollapsed ? 'Show sidebar' : 'Hide sidebar'}>
            <button
              type="button"
              onClick={toggleSidebar}
              className="p-1.5 text-content-tertiary hover:text-content-primary hover:bg-surface-tertiary rounded transition-colors"
              aria-label={sidebarCollapsed ? 'Show sidebar' : 'Hide sidebar'}
              aria-pressed={!sidebarCollapsed}
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
              </svg>
            </button>
          </Tooltip>
        )}

        {/* App icon and title */}
        <div className="flex shrink-0 items-center gap-2">
          <LogoIcon className="w-7 h-7 text-accent" />
          <span className="hidden font-semibold text-content-primary md:inline">Natscope</span>
        </div>

        {/* Divider */}
        <div className="hidden w-px h-6 bg-surface-hover sm:block" />

        {/* Connection info / selector */}
        <div
          className="min-w-0 sm:relative"
          ref={dropdownRef}
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setShowConnectionDropdown(false)
          }}
        >
          <button
            ref={dropdownTriggerRef}
            aria-haspopup="true"
            aria-expanded={showConnectionDropdown}
            onClick={() => {
              setShowConnectionDropdown(!showConnectionDropdown)
              if (!showConnectionDropdown) void refetchConnections()
            }}
            className="flex items-center gap-2 px-2 py-1.5 hover:bg-surface-tertiary rounded-md transition-colors max-w-full border border-transparent hover:border-border"
          >
            {/* Status dot */}
            <div
              role="img"
              aria-label={STATUS_LABELS[status]}
              className={`w-2 h-2 rounded-full shrink-0 ${quietConnect ? 'bg-gray-300' : STATUS_DOT_CLASSES[status]}`}
            />

            {connection ? (
              <>
                <span className="font-medium text-content-primary truncate" title={connection.name}>
                  {connection.name}
                </span>
                <span
                  className="hidden text-content-tertiary font-mono text-xs truncate sm:inline"
                  title={address}
                  data-testid="connected-url"
                >
                  {address}
                </span>
                <ConnectionBadges policy={policy} />
              </>
            ) : (
              <span className="text-content-tertiary">
                {!connectionId ? 'Choose a connection' : isListFailed ? 'Unknown connection' : '\u00a0'}
              </span>
            )}

            {connectionId && status !== 'connected' && !quietConnect && (
              <Badge
                variant={status === 'disconnected' ? 'error' : 'warning'}
                size="sm"
                className="shrink-0"
                aria-hidden="true"
              >
                {STATUS_LABELS[status]}
              </Badge>
            )}

            {serverVersion && (
              <span className="text-2xs font-medium text-accent-text bg-accent-light border border-blue-200 rounded px-1.5 py-0.5 shrink-0 hidden md:inline">
                v{serverVersion}
              </span>
            )}

            {/* Dropdown arrow */}
            <ChevronDownIcon className="w-4 h-4 text-content-muted shrink-0" />
          </button>

          {/* Connection dropdown */}
          {showConnectionDropdown && (
            <div className="absolute top-full inset-x-2 mt-1 bg-surface-primary sm:inset-x-auto sm:left-0 sm:w-80 border border-border rounded-lg shadow-lg z-dropdown">
                  {/* Saved connections list */}
                  <div className="max-h-64 overflow-auto">
                    {isLoadingConnections ? (
                      <div className="px-3 py-4 text-center text-content-tertiary text-sm flex items-center justify-center gap-2">
                        <svg className="animate-spin h-4 w-4 text-blue-500" fill="none" viewBox="0 0 24 24">
                          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                          <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                        </svg>
                        Loading connections...
                      </div>
                    ) : !savedConnections ? (
                      <div className="p-3">
                        <ErrorAlert message={`Failed to load the connections: ${getErrorMessage(connectionsError)}`} />
                        <Button
                          size="sm"
                          variant="secondary"
                          className="mt-2"
                          loading={isFetchingConnections}
                          onClick={() => void refetchConnections()}
                        >
                          Retry
                        </Button>
                      </div>
                    ) : savedConnections.length > 0 ? (
                      savedConnections.map((conn) => {
                        const isCurrent = conn.id === connectionId
                        return (
                          <Link
                            key={conn.id}
                            to={pageOf(conn.id)}
                            onClick={(event) => {
                              // The connection already on screen: nothing to open.
                              if (isCurrent && !isSettingsPath(pathname) && isPlainClick(event)) event.preventDefault()
                              setShowConnectionDropdown(false)
                            }}
                            aria-current={isCurrent ? 'true' : undefined}
                            className={`w-full px-3 py-2.5 text-left hover:bg-surface-secondary flex items-center gap-3 border-b border-gray-100 last:border-0 ${
                              isCurrent ? 'bg-accent-light' : ''
                            }`}
                          >
                            <div
                              role="img"
                              aria-label={isCurrent ? 'Active connection' : 'Inactive connection'}
                              className={`w-2 h-2 rounded-full shrink-0 ${isCurrent ? 'bg-green-500' : 'bg-gray-300'}`}
                            />
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="font-medium text-content-primary truncate" title={conn.name}>
                                  {conn.name}
                                </span>
                                <ConnectionBadges policy={{ readOnly: conn.readOnly, label: conn.label ?? null }} />
                              </div>
                              <div className="text-xs text-content-tertiary font-mono truncate" title={conn.urls.join(', ')}>
                                {conn.urls.join(', ')}
                              </div>
                            </div>
                            {conn.auth?.username && (
                              <span className="text-xs text-content-tertiary px-1.5 py-0.5 bg-surface-tertiary rounded">
                                {conn.auth.username}
                              </span>
                            )}
                          </Link>
                        )
                      })
                    ) : (
                      <div className="px-3 py-4 text-center text-content-tertiary text-sm">
                        No saved connections
                      </div>
                    )}
                  </div>

                  {/* New connection / Manage connections */}
                  <div className="p-2 border-t border-border bg-surface-secondary">
                    <Link
                      to={settingsPaths.connections}
                      onClick={() => setShowConnectionDropdown(false)}
                      className="w-full px-3 py-2 text-sm text-accent hover:bg-accent-light rounded-md flex items-center justify-center gap-2 font-medium"
                    >
                      <PlusIcon className="w-4 h-4" />
                      Manage Connections
                    </Link>
                  </div>
            </div>
          )}
        </div>

        {connection && (
          <div className="flex shrink-0 items-center gap-0.5">
            {/* Server info */}
            <Tooltip content="Server information">
              <button
                onClick={() => setShowServerInfo(true)}
                onMouseEnter={prefetchServerInfo}
                onFocus={prefetchServerInfo}
                className="p-1.5 text-content-muted hover:text-accent hover:bg-accent-light rounded-md transition-colors"
                aria-label="Server information"
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 12h14M5 12a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v4a2 2 0 01-2 2M5 12a2 2 0 00-2 2v4a2 2 0 002 2h14a2 2 0 002-2v-4a2 2 0 00-2-2m-2-4h.01M17 16h.01" />
                </svg>
              </button>
            </Tooltip>
            {/* Refresh */}
            <Tooltip content="Refresh">
              <button
                onClick={handleRefresh}
                disabled={isRefreshing}
                className="p-1.5 text-content-muted hover:text-content-secondary hover:bg-surface-tertiary rounded-md transition-colors"
                aria-label="Refresh"
              >
                <RefreshIcon className={`w-4 h-4 ${isRefreshing ? 'animate-spin' : ''}`} />
              </button>
            </Tooltip>
          </div>
        )}
      </div>

      {/* Right side - Settings */}
      <div className="flex shrink-0 items-center gap-2">
        <Tooltip content="Open settings">
          <Link
            to={settingsPaths.tab(lastSettingsTab())}
            aria-label="Settings"
            className="px-2 sm:px-3 py-1.5 text-sm font-medium text-gray-700 bg-surface-primary border border-border hover:border-blue-300 hover:bg-accent-light hover:text-accent-text rounded-md transition-colors flex items-center gap-2 shadow-sm"
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
            </svg>
            <span className="hidden sm:inline">Settings</span>
          </Link>
        </Tooltip>
      </div>
      {/* Server Info Modal */}
      {showServerInfo && connectionId && (
        <Suspense fallback={null}>
          <ServerInfo connectionId={connectionId} onClose={() => setShowServerInfo(false)} />
        </Suspense>
      )}
    </header>
  )
}
