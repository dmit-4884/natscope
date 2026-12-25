import { useQueryClient } from '@tanstack/react-query'
import { getServerInfo } from '@/api/stats'
import { useConnectionQuery } from '@/hooks/useConnectionQuery'
import { connectionKeys } from './connectionKeys'

/** What the NATS server says of itself. Every caller shares one answer; staleTime says how old it may be. */
export function useServerInfo(connectionId: string | null, staleTime?: number) {
  return useConnectionQuery({
    key: ['serverInfo'],
    connectionId,
    fetcher: (signal) => getServerInfo(connectionId!, signal),
    staleTime,
  })
}

/** Returns a function that reads the server information before somebody opens it. */
export function usePrefetchServerInfo(connectionId: string | null): () => void {
  const queryClient = useQueryClient()
  return () => {
    if (!connectionId) return
    void queryClient.prefetchQuery({
      queryKey: connectionKeys.serverInfo(connectionId),
      queryFn: ({ signal }) => getServerInfo(connectionId, signal),
    })
  }
}
