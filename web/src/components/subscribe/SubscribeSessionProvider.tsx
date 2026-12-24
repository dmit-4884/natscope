import { useCallback, useState, type ReactNode } from 'react'
import { LiveFeed, useLiveFeed } from '@/contexts/live'
import { useSubscribeDraft, withRecentSubjects } from '@/stores/drafts/subscribeDraft'
import type { SelectedMessage } from '@/types/messages'
import { useDisplayRate } from '../messages/unified/useDisplayRate'
import {
  SUBSCRIBE_PAYLOAD_CAP,
  SubscribeSessionContext,
  SubscribeStatusContext,
  type SubscribeSession,
  type SubscribeStatus,
} from './subscribeSession'

const INITIAL_LIMIT = 100

interface Props {
  connectionId: string
  children: ReactNode
}

function sessionStatus(running: boolean, allDenied: boolean, connected: boolean, failed: boolean): SubscribeStatus {
  if (!running) return 'idle'
  if (allDenied) return 'denied'
  if (failed) return 'failed'
  return connected ? 'live' : 'connecting'
}

/** The feed of the Subscribe page, which outlives a visit to another page. Give it the connection as its key. */
export function SubscribeSessionProvider({ connectionId, children }: Props) {
  const [draft, updateDraft] = useSubscribeDraft(connectionId)
  const [running, setRunning] = useState(false)
  const [query, setQuery] = useState('')
  const [subjectFilter, setSubjectFilter] = useState<string | null>(null)
  const [selected, setSelected] = useState<SelectedMessage | null>(null)
  const [muted, setMuted] = useState<string[]>([])
  const [rateOverride, setDisplayRate] = useState<number | undefined>()
  const { rate: displayRate, preferred: preferredRate } = useDisplayRate(running, rateOverride)

  const [feed] = useState(() => new LiveFeed(INITIAL_LIMIT))
  const { connect, ...live } = useLiveFeed({
    feed,
    connectionId,
    source: { subjects: draft.subjects, exclude: muted },
    enabled: running && draft.subjects.length > 0,
    maxDisplayRate: displayRate,
    maxPayloadBytes: SUBSCRIBE_PAYLOAD_CAP,
  })

  const recentSubjects = draft.recentSubjects
  const start = useCallback(
    (subjects: string[]) => {
      updateDraft({ recentSubjects: withRecentSubjects(recentSubjects, subjects) })
      setRunning(true)
    },
    [recentSubjects, updateDraft],
  )
  const stop = useCallback(() => {
    // Nothing more comes, so nothing is left to wait for.
    if (feed.getState().paused) feed.resume()
    setRunning(false)
  }, [feed])
  const mute = useCallback((subject: string) => {
    setMuted((prev) => (prev.includes(subject) ? prev : [...prev, subject]))
    setSubjectFilter((current) => (current === subject ? null : current))
  }, [])
  const unmute = useCallback((subject: string) => setMuted((prev) => prev.filter((s) => s !== subject)), [])

  const allDenied =
    running && draft.subjects.length > 0 && draft.subjects.every((s) => live.deniedSubjects.includes(s))

  const status = sessionStatus(running, allDenied, live.link.status === 'live' && !live.link.natsDown, live.link.status === 'stopped')

  const session: SubscribeSession = {
    running,
    allDenied,
    start,
    stop,
    feed,
    live,
    connect,
    displayRate,
    preferredRate,
    setDisplayRate,
    muted,
    mute,
    unmute,
    query,
    setQuery,
    subjectFilter,
    setSubjectFilter,
    selected,
    setSelected,
  }

  return (
    <SubscribeStatusContext.Provider value={status}>
      <SubscribeSessionContext.Provider value={session}>{children}</SubscribeSessionContext.Provider>
    </SubscribeStatusContext.Provider>
  )
}
