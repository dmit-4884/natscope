import { useMemo } from 'react'
import { useMutation, useMutationState, useQueryClient, type MutationState, type QueryClient } from '@tanstack/react-query'
import { requestMessage, type RequestMessageRequest, type RequestReply } from '@/api/publish'

export type { RequestMessageRequest, RequestReply }

type RequestState = MutationState<RequestReply, Error, RequestMessageRequest>

/** One request sent in this browser session, with its outcome. */
export interface RequestEntry {
  id: number
  state: RequestState
}

const MAX_ENTRIES = 20
const MAX_REPLY_BYTES = 32 * 1024 * 1024

const REQUEST_KEY = 'request'
const requestKey = (connectionId: string) => [REQUEST_KEY, connectionId] as const

const inFlight = new Map<string, AbortController>()

/** Drops the oldest settled requests once there are too many or their replies hold too much memory. */
function trimHistory(queryClient: QueryClient, connectionId: string): void {
  const cache = queryClient.getMutationCache()
  let kept = 0
  let bytes = 0
  for (const mutation of cache.findAll({ mutationKey: requestKey(connectionId) }).reverse()) {
    const state = mutation.state as RequestState
    kept += 1
    bytes += state.data?.size ?? 0
    if (kept > 1 && state.status !== 'pending' && (kept > MAX_ENTRIES || bytes > MAX_REPLY_BYTES)) cache.remove(mutation)
  }
}

export function useRequestMessage(connectionId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: requestKey(connectionId),
    mutationFn: async (request: RequestMessageRequest) => {
      const controller = new AbortController()
      inFlight.set(connectionId, controller)
      try {
        return await requestMessage(request, controller.signal)
      } finally {
        if (inFlight.get(connectionId) === controller) inFlight.delete(connectionId)
      }
    },
    onSettled: () => trimHistory(queryClient, connectionId),
    gcTime: Infinity,
    meta: { silent: true },
  })
}

export function cancelRequest(connectionId: string): void {
  inFlight.get(connectionId)?.abort()
}

/** Forgets every request and reply, for example when the connection is left. */
export function clearRequestHistory(queryClient: QueryClient): void {
  for (const controller of inFlight.values()) controller.abort()
  const cache = queryClient.getMutationCache()
  for (const mutation of cache.findAll({ mutationKey: [REQUEST_KEY] })) cache.remove(mutation)
}

/** The requests sent on this connection, newest first. */
export function useRequestHistory(connectionId: string): RequestEntry[] {
  const entries = useMutationState({
    filters: { mutationKey: requestKey(connectionId) },
    select: (mutation): RequestEntry => ({ id: mutation.mutationId, state: mutation.state as RequestState }),
  })
  return useMemo(() => [...entries].reverse(), [entries])
}
