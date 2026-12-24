import type { QueryClient } from '@tanstack/react-query'
import type { KeyChange } from '../domain/keyList'
import { kvKeys } from './queries/kvKeys'
import { changeKeyLists } from './queries/useKVKeys'

/** Brings what is on the screen up to a change this tab has made. The caller reads the key itself again. */
export function keyChanged(queryClient: QueryClient, connectionId: string, bucket: string, change: KeyChange): void {
  if (!changeKeyLists(queryClient, connectionId, bucket, [change])) {
    void queryClient.invalidateQueries({ queryKey: kvKeys.lists(connectionId, bucket) })
  }
  void queryClient.invalidateQueries({ queryKey: kvKeys.history(connectionId, bucket, change.key) })
  void queryClient.invalidateQueries({ queryKey: kvKeys.bucket(connectionId, bucket) })
  void queryClient.invalidateQueries({ queryKey: kvKeys.buckets(connectionId) })
}
