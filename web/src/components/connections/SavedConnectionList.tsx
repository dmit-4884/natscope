import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { getErrorMessage, stripErrorCodePrefix } from '@/api/errors'
import type { SavedConnection } from '@/api/connections'
import { useConnections, useTestConnection } from '@/contexts/connection'
import { QueryErrorState, Spinner } from '@/components/ui'
import { toast } from '@/utils/toast'
import { ConnectionBadges } from './ConnectionBadges'

interface Props {
  /** The page to open once the connection answers. */
  pageOf: (connectionId: string) => string
}

/** The saved connections to choose from. Each is probed first, so a dead server says so here instead of on every page. */
export function SavedConnectionList({ pageOf }: Props) {
  const navigate = useNavigate()
  const {
    data: savedConnections = [],
    isLoading: loadingConnections,
    error: connectionsError,
    refetch: refetchConnections,
  } = useConnections()
  const { mutateAsync: testConnection } = useTestConnection()
  const [connectingId, setConnectingId] = useState<string | null>(null)
  const [error, setError] = useState<{ id: string; message: string } | null>(null)

  const handleConnectToSaved = async (connection: SavedConnection) => {
    setConnectingId(connection.id)
    setError(null)
    try {
      const result = await testConnection({ urls: connection.urls, connectionId: connection.id })
      if (!result.success) {
        const message = result.error ? stripErrorCodePrefix(result.error) : 'Connection failed'
        setError({ id: connection.id, message })
        toast.error(`${connection.name}: ${message}`)
        return
      }
      navigate(pageOf(connection.id))
    } catch (err) {
      // The global MutationCache.onError already toasts; keep the row inline.
      setError({ id: connection.id, message: getErrorMessage(err) })
    } finally {
      setConnectingId(null)
    }
  }

  if (loadingConnections) {
    return (
      <div className="bg-surface-primary rounded-lg shadow-sm border border-border p-6 text-center text-content-tertiary">
        <svg className="animate-spin h-6 w-6 mx-auto text-blue-500 mb-2" fill="none" viewBox="0 0 24 24">
          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
          <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
        </svg>
        Loading connections...
      </div>
    )
  }

  if (connectionsError) {
    return (
      <QueryErrorState
        error={connectionsError}
        onRetry={() => void refetchConnections()}
        className="bg-surface-primary rounded-lg shadow-sm border border-border mb-4"
      />
    )
  }

  if (savedConnections.length === 0) {
    return (
      <div className="bg-surface-primary rounded-lg shadow-sm border border-border p-6 text-center text-content-tertiary mb-4">
        <svg className="mx-auto h-12 w-12 text-content-muted mb-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 7v10c0 2.21 3.582 4 8 4s8-1.79 8-4V7M4 7c0 2.21 3.582 4 8 4s8-1.79 8-4M4 7c0-2.21 3.582-4 8-4s8 1.79 8 4" />
        </svg>
        <p className="text-sm">No saved connections</p>
        <p className="text-xs text-content-muted mt-1">Create a new connection to get started</p>
      </div>
    )
  }

  return (
    <div className="bg-surface-primary rounded-lg shadow-sm border border-border overflow-hidden mb-4">
      <div className="px-4 py-3 bg-surface-secondary border-b border-border">
        <h2 className="text-sm font-semibold text-gray-700">Saved Connections</h2>
      </div>
      <div className="divide-y divide-gray-100">
        {savedConnections.map((conn) => (
          <button
            key={conn.id}
            onClick={() => void handleConnectToSaved(conn)}
            disabled={connectingId !== null}
            aria-busy={connectingId === conn.id}
            className={`w-full px-4 py-3 text-left hover:bg-surface-secondary flex items-center gap-3 transition-colors disabled:opacity-50 ${
              error?.id === conn.id ? 'bg-status-error-bg' : ''
            }`}
          >
            <div
              role="img"
              aria-label={
                connectingId === conn.id
                  ? 'Connecting'
                  : error?.id === conn.id
                    ? 'Connection error'
                    : 'Saved connection'
              }
              className={`w-2 h-2 rounded-full shrink-0 ${
                connectingId === conn.id
                  ? 'bg-amber-500 animate-pulse'
                  : error?.id === conn.id
                    ? 'bg-red-500'
                    : 'bg-gray-300'
              }`}
            />
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-medium text-content-primary truncate" title={conn.name}>{conn.name}</span>
                <ConnectionBadges policy={{ readOnly: conn.readOnly, label: conn.label ?? null }} />
              </div>
              <div className="text-xs text-content-tertiary font-mono truncate">{conn.urls.join(', ')}</div>
              {error?.id === conn.id && (
                <div className="text-xs text-status-error-text mt-0.5">{error.message}</div>
              )}
            </div>
            {conn.auth && conn.auth.method !== 'none' && (
              <span className="text-xs text-content-tertiary px-2 py-1 bg-surface-tertiary rounded">
                {conn.auth.method === 'userpass' ? conn.auth.username : conn.auth.method}
              </span>
            )}
            {conn.urls.length > 1 && (
              <span className="text-xs text-blue-500 px-1.5 py-0.5 bg-accent-light rounded">
                {conn.urls.length} servers
              </span>
            )}
            {connectingId === conn.id ? (
              <Spinner size="sm" className="shrink-0" />
            ) : (
              <svg className="w-4 h-4 text-content-muted shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
              </svg>
            )}
          </button>
        ))}
      </div>
    </div>
  )
}
