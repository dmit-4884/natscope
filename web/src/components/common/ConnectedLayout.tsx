import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate, Outlet } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import {
  isConnectionGone,
  rememberTabPage,
  useActiveConnection,
  useConnectionHealth,
  useSettingsPaths,
} from '@/contexts/connection'
import type { SavedConnection } from '@/api/connections'
import { rereadSharedData } from '@/hooks/sharedData'
import { CONNECTION_QUERY_PREFIX } from '@/hooks/useConnectionQuery'
import { isSettingsPath } from '@/utils/paths'
import { toast } from '@/utils/toast'
import { Spinner } from '@/components/ui'
import { ConnectionProblem } from '../connections/ConnectionProblem'
import { ConnectionNotFoundPage } from '../connections/ConnectionNotFoundPage'
import { SubscribeSessionProvider } from '../subscribe/SubscribeSessionProvider'
import CompactHeader from './CompactHeader'
import { MainContent } from './MainContent'
import Sidebar from './Sidebar'

export interface ConnectionOutletContext {
  /** The connection in the address; empty in settings opened from the start screen. */
  connectionId: string
  currentConnection: SavedConnection | null
  handleOpenMappings: (subjectPattern?: string, type?: { messageType?: string; sourceId?: string }) => void
}

/** Says when the client went over to another server of the connection, and reads everything again from there. */
function useServerMoves(connection: SavedConnection | null, url: string | undefined) {
  const queryClient = useQueryClient()
  const last = useRef<{ connectionId: string; url: string } | null>(null)
  const connectionId = connection?.id
  const name = connection?.name

  useEffect(() => {
    if (!connectionId || !url) return
    const previous = last.current
    last.current = { connectionId, url }
    if (previous?.connectionId !== connectionId || previous.url === url) return
    toast.info(`${name} went over from ${previous.url} to ${url}`)
    void queryClient.invalidateQueries({ queryKey: [CONNECTION_QUERY_PREFIX, connectionId] })
  }, [connectionId, name, url, queryClient])
}

/** The frame of the pages of a connection and of the settings: the header, the sidebar and the page itself. */
export default function ConnectedLayout() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { pathname, search } = useLocation()
  const inSettings = isSettingsPath(pathname)
  const { connectionId, connection, isMissing, isListFailed } = useActiveConnection()
  const { url, queryError } = useConnectionHealth(isMissing ? null : connectionId)

  useEffect(() => {
    if (connection && !inSettings) rememberTabPage(pathname + search)
  }, [connection, inSettings, pathname, search])

  // Somebody deleted the connection past this browser, so the list here still has it.
  const isGone = isConnectionGone(queryError)
  useEffect(() => {
    if (isGone) rereadSharedData(queryClient, ['connections'])
  }, [isGone, queryClient])

  useServerMoves(connection, url)

  const [seen, setSeen] = useState<SavedConnection | null>(null)
  if (connection && connection !== seen) setSeen(connection)

  const settingsPaths = useSettingsPaths()
  const handleOpenMappings = useCallback(
    (subjectPattern?: string, type?: { messageType?: string; sourceId?: string }) => navigate(settingsPaths.mappings(subjectPattern, type)),
    [navigate, settingsPaths],
  )

  const outletContext = useMemo<ConnectionOutletContext>(
    () => ({ connectionId: connectionId ?? '', currentConnection: connection, handleOpenMappings }),
    [connectionId, connection, handleOpenMappings],
  )

  const page = () => {
    if (inSettings) return <Outlet context={outletContext} />
    if (isMissing) return <ConnectionNotFoundPage name={seen?.id === connectionId ? seen?.name : undefined} />
    // Without the list natscope cannot tell whether the connection exists; its pages still answer for themselves.
    if (connection || isListFailed) return <Outlet context={outletContext} />
    return (
      <div className="flex-1 flex items-center justify-center reveal-after-delay">
        <Spinner size="lg" />
      </div>
    )
  }

  return (
    <>
      <CompactHeader hasSidebar={!inSettings} />
      {connectionId && !isMissing && <ConnectionProblem connectionId={connectionId} />}

      {/* The key starts the pages of another connection afresh. */}
      <SubscribeSessionProvider key={connectionId} connectionId={connectionId ?? ''}>
        <div className="flex-1 min-h-0 flex overflow-hidden">
          {connectionId && (connection || isListFailed) && <Sidebar connectionId={connectionId} drawerOnly={inSettings} />}
          <MainContent>{page()}</MainContent>
        </div>
      </SubscribeSessionProvider>
    </>
  )
}
