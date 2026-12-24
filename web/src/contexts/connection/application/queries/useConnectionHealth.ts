import { useSyncExternalStore } from 'react'
import { getErrorMessage, getErrorReason } from '@/api/errors'
import { noAnswerOf } from '@/api/grpc/noAnswer'
import { natscopeLink } from '@/api/grpc/transport'
import { getHealth } from '@/api/stats'
import { HEALTH_KEY } from '@/hooks/queryClient'
import { useConnectionQuery } from '@/hooks/useConnectionQuery'
import { resolveConnectionStatus, type ConnectionStatus } from '../../domain/value-objects/ConnectionStatus'
import { isLinkLost } from './connectionHealthError'

const HEALTH_POLL_INTERVAL_MS = 5_000

const PROBLEMS: Partial<Record<ConnectionStatus, string>> = {
  not_responding:
    'NATS does not answer. The connection is open, but the server sends nothing back: it hangs, or the network on the way to it is cut',
  reconnecting: 'The connection to NATS is lost. Natscope keeps trying to get it back',
  disconnected: 'Natscope is not connected to NATS',
}

/** The reasons that stay until somebody changes the connection. */
const UP_TO_THE_USER = new Set<string | null>(['NATS_AUTHORIZATION_VIOLATION', 'CONNECTION_SECRETS_MISSING'])

export function useConnectionHealth(connectionId: string | null) {
  const { data: health, error, isPending, refetch } = useConnectionQuery({
    key: [HEALTH_KEY],
    connectionId,
    fetcher: (signal) => getHealth(connectionId!, signal),
    retry: false,
    refetchOnWindowFocus: 'always',
    refetchInterval: HEALTH_POLL_INTERVAL_MS,
    staleTime: 0,
  })
  const linkFailure = useSyncExternalStore(natscopeLink.subscribe, natscopeLink.getFailure)
  const noAnswer = linkFailure ?? noAnswerOf(error)

  const status: ConnectionStatus = resolveConnectionStatus({
    // What the last answer said is no news any more once a check failed.
    reported: error ? undefined : health?.status,
    isPending: !!connectionId && isPending,
    hasError: !!error,
    isNatscopeDown: !!noAnswer,
    isLinkLost: isLinkLost(error),
  })

  return {
    status,
    /** What is wrong, for the user; undefined while the connection is up or not checked yet. */
    problem: noAnswer?.message ?? (error && !isLinkLost(error) ? getErrorMessage(error) : PROBLEMS[status]),
    /** The problem does not pass by itself: the connection has to be changed. */
    needsEdit: !noAnswer && UP_TO_THE_USER.has(getErrorReason(error)),
    /** The server the connection is on now; undefined while there is none. */
    url: health?.url || undefined,
    rtt: health?.rtt,
    queryError: error,
    serverVersion: health?.server_version,
    refetch,
  }
}
