import { useMutation, useQueryClient } from '@tanstack/react-query'
import { isMappingChanged } from '@/api/configChanged'
import { describeFailure } from '@/api/errors'
import { publishMessage, type PublishRequest } from '@/api/publish'
import { mappingKeys } from '@/contexts/mappings'
import { streamKeys } from '@/contexts/streams'
import { toast } from '@/utils/toast'
import { messageKeys } from '../queries/messageKeys'

interface PublishVariables {
  request: PublishRequest
  streamName: string
  /** Names the connection in the messages to the user, such as " on prod". */
  on: string
  repeats: boolean
}

/** Publishes a message to a stream and tells the user what came of it. */
export function usePublishMessage() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ request }: PublishVariables) => publishMessage(request),
    onSuccess: (response, { on, request, repeats }) => {
      if (request.without_ack) {
        toast.success(`Message sent to ${response.stream}${on}. The stream has No Ack on, so NATS does not confirm it.`)
        return
      }
      const counter = response.counter_value !== undefined ? ` · counter is now ${response.counter_value}` : ''
      toast.success(`Message published to ${response.stream}${on}, sequence: ${response.sequence}${counter}`)
      if (repeats) toast.info(`The schedule runs until you delete message #${response.sequence}.`)
      if (response.duplicate) {
        toast.warning('Message was a duplicate (matched Nats-Msg-Id within the dedup window)')
      }
      if (response.history_error) {
        toast.warning(`The message is published but missing from the publish history: ${response.history_error}`)
      }
    },
    onError: (error, { streamName: stream, on }) => {
      toast.error(describeFailure(`publish to ${stream}${on}`, error))
      if (isMappingChanged(error)) void queryClient.invalidateQueries({ queryKey: mappingKeys.all })
    },
    // After an error too: a publish that timed out may still have reached the stream.
    onSettled: (response, _error, sent) => {
      const connection = sent.request.connection_id
      const stream = response?.stream ?? sent.streamName
      queryClient.invalidateQueries({ queryKey: messageKeys.publishHistory(connection) })
      queryClient.invalidateQueries({ queryKey: streamKeys.messages(connection, stream) })
      queryClient.invalidateQueries({ queryKey: streamKeys.detail(connection, stream) })
    },
  })
}
