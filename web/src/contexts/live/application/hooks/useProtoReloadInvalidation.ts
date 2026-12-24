import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { plural } from '@/utils/plural'
import { toast } from '@/utils/toast'
import { rereadSharedData } from '@/hooks/sharedData'

import type { LiveStreamClient } from '../LiveStreamClient'

/**
 * On proto-reload events, invalidate react-query caches that depend on the
 * proto registry (proto, mappings, protoSources, messages, KV values) and toast so the
 * operator knows decoded views changed.
 */
export function useProtoReloadInvalidation(client: LiveStreamClient | null) {
  const queryClient = useQueryClient()

  useEffect(() => {
    if (!client) return

    const previous = client.onProtoReload
    client.onProtoReload = (payload) => {
      previous?.(payload)

      rereadSharedData(queryClient, ['schemas'])

      toast.info(`Proto schemas reloaded — ${plural(payload.messages_count, 'message type')} available`, { id: 'proto-reload' })
    }

    return () => {
      client.onProtoReload = previous
    }
  }, [client, queryClient])
}
