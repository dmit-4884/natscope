import { useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { isMessageGone, OtherMessageError, storedMessageQuery, useStoredMessage } from '@/contexts/messages'
import { useMessagesPolicy } from '@/contexts/settings'
import { isAddressable } from '@/shared/domain/sequence'
import type { SelectedMessage } from '@/types/messages'
import { toSelectedHistoryMessage } from './unified/selectedMessage'

/** What the stream says about a message on the screen. */
export interface StoredState {
  /** `gone`: it left the stream. `other`: its number stands for another message. `unknown`: nobody could say. */
  is: 'here' | 'checking' | 'gone' | 'other' | 'unknown'
  error: unknown
  recheck: () => void
}

/**
 * The selected message, kept as the stream has it: the selection is a copy from a list, and the stream goes on. A message
 * without a number the server can be asked by, such as one that came over core NATS, stays the copy it is.
 */
export function useViewedMessage(connectionId: string | null, streamName: string | null, selected: SelectedMessage | null) {
  const queryClient = useQueryClient()
  const previewBytes = useMessagesPolicy().maxPayloadBytesInList
  const identity = useMemo(
    () =>
      streamName && selected?.sequence && isAddressable(selected.sequence)
        ? { sequence: selected.sequence, timestamp: selected.timestamp }
        : null,
    [streamName, selected?.sequence, selected?.timestamp],
  )

  const [wholeId, setWholeId] = useState<string | null>(null)
  const wantsWhole = selected !== null && wholeId === selected.id
  const query = useStoredMessage(connectionId, streamName, identity, wantsWhole ? 0 : previewBytes)

  const message = useMemo<SelectedMessage | null>(
    () => (query.data && selected ? { ...toSelectedHistoryMessage(query.data), reply: selected.reply } : selected),
    [query.data, selected],
  )

  const state = (): StoredState['is'] => {
    if (query.error instanceof OtherMessageError) return 'other'
    if (isMessageGone(query.error)) return 'gone'
    if (query.error) return 'unknown'
    return identity && !query.data ? 'checking' : 'here'
  }

  /** Reads the message with all of its payload and shows it so from then on. */
  const readWhole = async (): Promise<SelectedMessage | null> => {
    if (!message?.truncated) return message
    if (!identity) return null
    const whole = await queryClient.fetchQuery(storedMessageQuery(connectionId, streamName, identity, 0))
    setWholeId(selected!.id)
    return toSelectedHistoryMessage(whole)
  }

  return {
    message,
    /** The number and the time to act on the message by; null when it cannot be addressed. */
    identity,
    stored: { is: state(), error: query.error, recheck: () => void query.refetch() } satisfies StoredState,
    isTruncated: message?.truncated === true,
    isLoadingWhole: wantsWhole && message?.truncated === true && query.isFetching,
    showWhole: () => setWholeId(selected?.id ?? null),
    readWhole,
  }
}
