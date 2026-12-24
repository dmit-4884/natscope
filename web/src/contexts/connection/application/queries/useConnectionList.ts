import { useQuery } from '@tanstack/react-query'
import { getConnections } from '@/api/connections'
import { connectionKeys } from './connectionKeys'

export function useConnections() {
  return useQuery({
    queryKey: connectionKeys.all,
    queryFn: getConnections,
    // Every part of the page asks for the list, and each would try a failed one again as it appears.
    retryOnMount: false,
  })
}
