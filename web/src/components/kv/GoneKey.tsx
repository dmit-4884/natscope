import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { isKeyNotFound } from '@/api/errors'
import { EmptyState, QueryErrorState, Spinner, SubmitButton } from '@/components/ui'
import { kvKeys, useKVKeyHistory, useSaveKVKey } from '@/contexts/kv'
import type { KVEntry } from '@/types/management'
import { decodeBase64ToBytes } from '@/utils/base64'
import { formatDateTime } from '@/utils/formatters'
import { KeyHeader } from './KeyHeader'
import { RevisionList } from './KeyHistory'
import { keyNameError } from './keyName'

interface GoneKeyProps {
  connectionId: string
  bucket: string
  name: string
  readOnly: boolean
}

/** Stands in for the value of a key that is not in the bucket: what is left of it, and a way to bring a value back. */
export function GoneKey({ connectionId, bucket, name, readOnly }: GoneKeyProps) {
  const queryClient = useQueryClient()
  const { data, error, isFetching, refetch } = useKVKeyHistory(connectionId, bucket, name)
  const save = useSaveKVKey(connectionId, bucket)
  const last = data?.[data.length - 1]
  const isBack = last?.operation === 'put' && !isFetching

  useEffect(() => {
    if (isBack) void queryClient.invalidateQueries({ queryKey: kvKeys.key(connectionId, bucket, name) })
  }, [isBack, queryClient, connectionId, bucket, name])

  if (error && !isKeyNotFound(error)) return <QueryErrorState error={error} title="Failed to load the history" onRetry={() => void refetch()} />
  if (!error && (!last || last.operation === 'put')) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <Spinner size="lg" />
      </div>
    )
  }
  if (error || !last) {
    return (
      <EmptyState
        title={`There is no key "${name}"`}
        description="It may have expired, or somebody cleared the bucket. Nothing of it is left."
      />
    )
  }

  const canRestore = !readOnly && !keyNameError(name)
  const hasValues = data.some((entry) => entry.operation === 'put')
  const restore = (entry: KVEntry) =>
    save.mutateAsync({ key: name, value: decodeBase64ToBytes(entry.value), expectedRevision: last.revision }).catch(() => undefined) // toasted by the hook

  return (
    <>
      <KeyHeader name={name}>
        <p data-testid="kv-key-gone">
          {last.operation === 'delete' ? 'Deleted' : 'Purged or expired'} {formatDateTime(last.created)}.{' '}
          {hasValues ? 'The bucket still has its earlier values.' : 'The bucket has none of its earlier values.'}
        </p>
      </KeyHeader>
      <div className="flex-1 overflow-auto p-4">
        <RevisionList
          entries={data}
          action={(entry) =>
            canRestore && (
              <SubmitButton size="sm" variant="secondary" onSubmit={() => restore(entry)} aria-label={`Restore revision ${entry.revision}`}>
                Restore
              </SubmitButton>
            )
          }
        />
      </div>
    </>
  )
}
