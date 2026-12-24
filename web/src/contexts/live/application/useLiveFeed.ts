import { useEffect, useRef, useSyncExternalStore } from 'react'
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import { rereadSharedData } from '@/hooks/sharedData'
import { usePageVisible } from '@/hooks/usePageVisible'
import { toast } from '@/utils/toast'
import { LiveLink, type LiveRequest, type ReloadCause } from './liveLink'
import type { FeedState, LiveFeed } from './LiveFeed'

/** The conditions on the message itself, as the message search has them. */
export interface LiveConditions {
  text?: string
  regex?: boolean
  headerName?: string
  headerValue?: string
}

/** Where the messages of a feed come from: what a stream stores, or what is published on core NATS subjects. */
export type LiveSource =
  | { stream: string; subjectFilter?: string; conditions?: LiveConditions }
  | { subjects: string[]; exclude: string[] }

interface Options {
  feed: LiveFeed
  connectionId: string | null
  source: LiveSource | null
  /** False closes the connection; the feed keeps what it has. */
  enabled: boolean
  maxDisplayRate?: number
  maxPayloadBytes?: number
}

function toRequest(feed: LiveFeed, connectionId: string, source: LiveSource): LiveRequest {
  if ('subjects' in source) return { connectionId, source: { case: 'subjects', value: source } }
  const position = feed.position()
  return {
    connectionId,
    source: {
      case: 'stream',
      value: {
        name: source.stream,
        subjectFilter: source.subjectFilter,
        fromSequence: position?.sequence,
        streamCreatedAt: position?.streamCreatedAt,
        seenAt: position?.seenAt,
      },
    },
    filter: source.conditions,
  }
}

function onReload(queryClient: QueryClient, cause: ReloadCause): void {
  rereadSharedData(queryClient, [cause])
  toast.info(
    cause === 'schemas'
      ? 'The Protobuf schemas changed: new messages are decoded with the new ones'
      : 'The subject mappings changed: new messages are decoded with them',
    { id: 'live-reload' },
  )
}

/**
 * Keeps the feed connected while the page is visible: a tab in the background lets go of its connection, as the browser has
 * few of them.
 */
export function useLiveFeed({ feed, connectionId, source, enabled, maxDisplayRate, maxPayloadBytes }: Options): FeedState & {
  /** Connects now, in place of another tab if need be. */
  connect: () => void
} {
  const queryClient = useQueryClient()
  const visible = usePageVisible()
  const active = enabled && visible && !!connectionId && !!source
  const linkRef = useRef<LiveLink | null>(null)

  // A source is made anew on every render; what counts is what is in it.
  const sourceKey = JSON.stringify(source)
  useEffect(() => {
    if (!active) return
    const wanted = JSON.parse(sourceKey) as LiveSource
    if ('stream' in wanted) feed.useFilter(JSON.stringify([wanted.subjectFilter, wanted.conditions]))
    feed.opening()
    const link = new LiveLink({
      feed,
      request: () => ({ ...toRequest(feed, connectionId, wanted), maxDisplayRate, maxPayloadBytes }),
      onReload: (cause) => onReload(queryClient, cause),
    })
    linkRef.current = link
    return () => {
      link.close()
      linkRef.current = null
      feed.ended(document.visibilityState === 'hidden' ? 'hidden' : 'stopped')
      feed.setLink({ status: 'idle' })
    }
  }, [feed, connectionId, active, sourceKey, maxDisplayRate, maxPayloadBytes, queryClient])

  const state = useSyncExternalStore(feed.subscribe, feed.getState)
  return { ...state, connect: () => linkRef.current?.connect() }
}
