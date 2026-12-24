import { getAccessDenial } from '@/api/errors'
import * as api from '@/api/management'
import { useConnectionQuery } from '@/hooks/useConnectionQuery'
import { CONSUMERS_REFRESH_MS } from './useConsumersOverview'

export function useConsumers(
  connectionId: string | undefined,
  streamName: string | undefined,
) {
  return useConnectionQuery({
    key: ['consumers', streamName],
    connectionId: connectionId ?? null,
    enabled: !!streamName,
    fetcher: (signal) => api.listConsumers(connectionId!, streamName!, signal),
    // The numbers move by themselves; a refused list stays refused.
    refetchInterval: (_data, error) => (getAccessDenial(error) ? false : CONSUMERS_REFRESH_MS),
    staleTime: 0,
  })
}
