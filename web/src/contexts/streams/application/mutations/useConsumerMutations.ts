import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from '@/utils/toast'
import * as api from '@/api/management'
import { describeUpdateFailure } from '@/api/configChanged'
import { describeFailure } from '@/api/errors'
import { formatDateTime } from '@/utils/formatters'
import type { ConsumerCreateRequest, ConsumerUpdateRequest } from '@/types/management'
import type { ConsumerInfo } from '@/types/nats'
import type { Int } from '@/utils/numbers'
import { streamKeys } from '../queries/streamKeys'

type List = ConsumerInfo[] | undefined

interface Action<V, R> {
  run: (connectionId: string, streamName: string, variables: V) => Promise<R>
  /** Shows the result in the list before the server is asked for it again. */
  apply?: (list: ConsumerInfo[], result: R, variables: V) => ConsumerInfo[]
  onDone: (result: R, variables: V) => void
  failed: (error: Error) => string
}

/** A write to the consumers of a stream. They are read again however it ends: a lost answer does not tell, and a refusal may mean that the consumer is gone. */
function useConsumerAction<V, R>(connectionId: string | null, streamName: string | undefined, { run, apply, onDone, failed }: Action<V, R>) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (variables: V) => {
      if (!connectionId || !streamName) throw new Error('No connection or stream')
      return run(connectionId, streamName, variables)
    },
    onSuccess: (result, variables) => {
      if (apply) {
        queryClient.setQueryData(streamKeys.consumers(connectionId, streamName), (list: List) => list && apply(list, result, variables))
      }
      onDone(result, variables)
    },
    onError: (error: Error) => void toast.error(failed(error)),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: streamKeys.detail(connectionId, streamName) })
      void queryClient.invalidateQueries({ queryKey: streamKeys.consumers(connectionId, streamName) })
    },
  })
}

const withConsumer = (list: ConsumerInfo[], consumer: ConsumerInfo) => [...list.filter((c) => c.name !== consumer.name), consumer]

export const useCreateConsumer = (connectionId: string | null, streamName: string | undefined) =>
  useConsumerAction(connectionId, streamName, {
    run: (connection, stream, config: ConsumerCreateRequest) => api.createConsumer(connection, stream, config),
    apply: withConsumer,
    onDone: ({ name }) => toast.success(`Consumer "${name}" created`),
    failed: (error) => describeFailure('create consumer', error),
  })

export const useUpdateConsumer = (connectionId: string | null, streamName: string | undefined) =>
  useConsumerAction(connectionId, streamName, {
    run: (connection, stream, { name, config, expectedInfo }: { name: string; config: ConsumerUpdateRequest; expectedInfo?: string }) =>
      api.updateConsumer(connection, stream, name, config, expectedInfo),
    apply: withConsumer,
    onDone: ({ name }) => toast.success(`Consumer "${name}" updated`),
    failed: (error) => describeUpdateFailure('consumer', error),
  })

export const useDeleteConsumer = (connectionId: string | null, streamName: string | undefined) =>
  useConsumerAction(connectionId, streamName, {
    run: (connection, stream, name: string) => api.deleteConsumer(connection, stream, name),
    apply: (list, _result, name) => list.filter((c) => c.name !== name),
    onDone: (_result, name) => toast.success(`Consumer "${name}" deleted`),
    failed: (error) => describeFailure('delete consumer', error),
  })

export const usePauseConsumer = (connectionId: string | null, streamName: string | undefined) =>
  useConsumerAction(connectionId, streamName, {
    run: (connection, stream, { name, pauseUntil }: { name: string; pauseUntil: Date }) => api.pauseConsumer(connection, stream, name, pauseUntil),
    onDone: ({ paused, pause_until: until }, { name }) =>
      paused
        ? toast.success(`Consumer "${name}" paused${until ? ` until ${formatDateTime(until)}` : ''}`)
        : toast.warning(`Consumer "${name}" was not paused: the pause time must be in the future`),
    failed: (error) => describeFailure('pause consumer', error),
  })

export const useResumeConsumer = (connectionId: string | null, streamName: string | undefined) =>
  useConsumerAction(connectionId, streamName, {
    run: (connection, stream, name: string) => api.resumeConsumer(connection, stream, name),
    onDone: (_result, name) => toast.success(`Consumer "${name}" resumed`),
    failed: (error) => describeFailure('resume consumer', error),
  })

export const useResetConsumer = (connectionId: string | null, streamName: string | undefined) =>
  useConsumerAction(connectionId, streamName, {
    run: (connection, stream, { name, sequence }: { name: string; sequence?: Int }) => api.resetConsumer(connection, stream, name, sequence),
    onDone: ({ reset_seq: sequence }, { name }) => toast.success(`Consumer "${name}" reset; delivery restarts at stream sequence ${sequence}`),
    failed: (error) => describeFailure('reset consumer', error),
  })

export const useUnpinConsumer = (connectionId: string | null, streamName: string | undefined) =>
  useConsumerAction(connectionId, streamName, {
    run: (connection, stream, { name, group }: { name: string; group: string }) => api.unpinConsumer(connection, stream, name, group),
    onDone: (_result, { group }) => toast.success(`Unpinned the client of group "${group}"`),
    failed: (error) => describeFailure('unpin', error),
  })
