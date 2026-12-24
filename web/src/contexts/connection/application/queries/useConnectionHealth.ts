import { getHealth } from '@/api/stats'
import { useConnectionQuery } from '@/hooks/useConnectionQuery'
import { resolveConnectionStatus, type ConnectionStatus } from '../../domain/value-objects/ConnectionStatus'
import { isTransientHealthError } from './connectionHealthError'

const HEALTH_POLL_INTERVAL_MS = 5_000

export function useConnectionHealth(connectionId: string | null) {
  const { data: health, error, isPending, refetch } = useConnectionQuery({
    key: ['health'],
    connectionId,
    fetcher: (signal) => getHealth(connectionId!, signal),
    retry: false,
    refetchOnWindowFocus: 'always',
    refetchInterval: HEALTH_POLL_INTERVAL_MS,
    staleTime: 0,
  })

  const status: ConnectionStatus = resolveConnectionStatus({
    reported: health?.status,
    isPending: !!connectionId && isPending,
    hasError: !!error,
    isTransientError: isTransientHealthError(error),
  })

  return {
    status,
    /** The server the connection is on now; undefined while there is none. */
    url: health?.url || undefined,
    rtt: health?.rtt,
    error: health?.error,
    queryError: error,
    serverVersion: health?.server_version,
    refetch,
  }
}
