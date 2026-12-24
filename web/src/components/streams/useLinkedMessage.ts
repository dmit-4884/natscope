import { useEffect, useState } from 'react'
import { useStreamMessage } from '@/contexts/messages'
import type { SelectedMessage } from '@/types/messages'
import { toSelectedHistoryMessage } from '../messages/unified/selectedMessage'

const HISTORY_ID = /^history-(\d+)$/

export function linkedSequence(param: string | null): number | null {
  const match = HISTORY_ID.exec(param ?? '')
  return match ? Number(match[1]) : null
}

/** Longer than the address needs to follow the selection. */
const ADDRESS_FOLLOWS_MS = 200

interface Options {
  connectionId: string | null
  streamName: string | null
  param: string | null
  selected: SelectedMessage | null
  onFound: (message: SelectedMessage) => void
  onMissing: (sequence: number, error: unknown) => void
}

/**
 * Opens the message the address names. The address follows a selection a moment later: until it does, it still names the
 * message before, which must not come back.
 */
export function useLinkedMessage({ connectionId, streamName, param, selected, onFound, onMissing }: Options) {
  const sequence = linkedSequence(param)
  /** The address whose message has been open. */
  const [opened, setOpened] = useState<string | null>(null)
  if (opened !== param && (param === null || selected?.id === param)) setOpened(param)
  const wanted = sequence != null && selected?.id !== param && opened !== param ? sequence : null
  useEffect(() => {
    if (param === null || selected || opened !== param) return
    // The address stays when the message was not closed but dropped, with all that was read from another server.
    const timer = setTimeout(() => setOpened(null), ADDRESS_FOLLOWS_MS)
    return () => clearTimeout(timer)
  }, [param, selected, opened])
  const { data, error } = useStreamMessage(connectionId, streamName, wanted)

  useEffect(() => {
    if (wanted != null && data?.sequence === wanted) onFound(toSelectedHistoryMessage(data))
  }, [wanted, data, onFound])

  useEffect(() => {
    if (wanted != null && error) onMissing(wanted, error)
  }, [wanted, error, onMissing])
}
