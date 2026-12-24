import { useEffect, useMemo, useState } from 'react'
import { useLinkedMessage as useLinkedQuery } from '@/contexts/messages'
import type { SelectedMessage } from '@/types/messages'
import { toSelectedHistoryMessage } from '../messages/unified/selectedMessage'
import { parseMessageLink, selectedLink } from './messageLink'

/** Longer than the address needs to follow the selection. */
const ADDRESS_FOLLOWS_MS = 200

interface Options {
  connectionId: string | null
  streamName: string | null
  param: string | null
  selected: SelectedMessage | null
  maxPayloadBytes: number
  onFound: (message: SelectedMessage) => void
  onMissing: (sequence: number, error: unknown) => void
}

/**
 * Opens the message the address names. The address follows a selection a moment later: until it does, it still names the
 * message before, which must not come back.
 */
export function useLinkedMessage({ connectionId, streamName, param, selected, maxPayloadBytes, onFound, onMissing }: Options) {
  const link = useMemo(() => parseMessageLink(param), [param])
  const isOpen = param !== null && selected !== null && (selectedLink(selected) === param || String(selected.sequence) === param)
  /** The address whose message has been open. */
  const [opened, setOpened] = useState<string | null>(null)
  if (opened !== param && (param === null || isOpen)) setOpened(param)
  const wanted = !isOpen && opened !== param ? link : null
  useEffect(() => {
    if (param === null || selected || opened !== param) return
    // The address stays when the message was not closed but dropped, with all that was read from another server.
    const timer = setTimeout(() => setOpened(null), ADDRESS_FOLLOWS_MS)
    return () => clearTimeout(timer)
  }, [param, selected, opened])
  const { data, error } = useLinkedQuery(connectionId, streamName, wanted, maxPayloadBytes)

  useEffect(() => {
    if (wanted && data?.sequence === wanted.sequence) onFound(toSelectedHistoryMessage(data))
  }, [wanted, data, onFound])

  useEffect(() => {
    if (wanted && error) onMissing(wanted.sequence, error)
  }, [wanted, error, onMissing])
}
