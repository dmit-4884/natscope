import { CONNECTION_QUERY_PREFIX } from '@/hooks/useConnectionQuery'

export const discoveryKeys = {
  services: (connectionId: string | null) =>
    [CONNECTION_QUERY_PREFIX, connectionId, 'discovery', 'services'] as const,
}
