import { useMutation, useQueryClient } from '@tanstack/react-query'
import { isOutcomeUnknown } from '@/api/errors'
import { deleteMessage } from '@/api/management'
import { streamKeys } from '@/contexts/streams'
import { dropCachedMessage } from '../queries/dropCachedMessage'
import { isMessageGone, readStored, type MessageIdentity } from '../queries/storedMessage'

/** `gone`: somebody else was first. */
export type DeleteOutcome = 'deleted' | 'gone'

async function deleteStored(connectionId: string, streamName: string, message: MessageIdentity, secure: boolean): Promise<DeleteOutcome> {
  // One byte of the payload is enough to know the message.
  const look = () => readStored(connectionId, streamName, message, undefined, 1)
  try {
    await look()
    await deleteMessage(connectionId, streamName, message.sequence, secure)
    return 'deleted'
  } catch (error) {
    if (isMessageGone(error)) return 'gone'
    // The answer is lost, but the stream tells whether the message is still there.
    if (isOutcomeUnknown(error) && (await look().then(() => false, isMessageGone))) return 'deleted'
    throw error
  }
}

/** Deletes the very message the user looks at; fails with OtherMessageError when its number stands for another one. */
export function useDeleteMessage(connectionId: string | null, streamName: string | null) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ message, secure }: { message: MessageIdentity; secure: boolean }) =>
      deleteStored(connectionId!, streamName!, message, secure),
    onSuccess: (_outcome, { message }) => {
      dropCachedMessage(queryClient, connectionId!, streamName!, message.sequence)
      // The count and the first sequence in the header come from the stream detail.
      void queryClient.invalidateQueries({ queryKey: streamKeys.detail(connectionId, streamName!) })
    },
    onError: () => queryClient.invalidateQueries({ queryKey: streamKeys.messages(connectionId, streamName!) }),
    meta: { action: 'delete the message' },
  })
}
