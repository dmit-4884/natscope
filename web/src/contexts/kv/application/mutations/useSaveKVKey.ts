import { useMutation, useQueryClient } from '@tanstack/react-query'
import * as api from '@/api/management'
import { describeFailure, isKeyNotFound, isOutcomeUnknown } from '@/api/errors'
import type { KVEntry } from '@/types/management'
import { parseJson } from '@/utils/json'
import { stableJson } from '@/utils/stableJson'
import { toast } from '@/utils/toast'
import { keyChanged } from '../keyChanged'
import { kvKeys } from '../queries/kvKeys'

export interface KeyWrite {
  key: string
  value: string | Uint8Array | api.KVProtoValue
  /** The revision the user has seen; the write fails once the key has another one. */
  expectedRevision?: number
  /** Nanoseconds; only a new key takes it. */
  ttl?: number
  /** Fails when the key exists. */
  createOnly?: boolean
}

/** Whether an entry is what the write was to leave. For Protobuf a "no" is a guess, as defaults may look different. */
function holds(entry: KVEntry, { value, ttl }: KeyWrite): boolean {
  // Saving without a TTL ends that of the key, so the value alone is not all of the write.
  if (!!entry.ttl !== !!ttl) return false
  if (!api.isProtoValue(value)) return entry.value === api.encodeKVValue(value)
  try {
    return entry.decoded?.messageType === value.messageType && stableJson(entry.decoded.data) === stableJson(parseJson(value.json))
  } catch {
    return false
  }
}

/** What to say about a write without an answer, once the key was read again; `entry` is null for a key that is not there. */
function describeLostWrite({ value, expectedRevision }: KeyWrite, entry: KVEntry | null): string {
  const lost = 'The answer to the save was lost, and '
  if (!entry) return `${lost}the key is not in the bucket, so nothing was saved. Save it again.`
  if (entry.revision === expectedRevision) return `${lost}the key still holds revision ${entry.revision}, so nothing was saved. Save it again.`
  return `${lost}the key holds revision ${entry.revision} now. ${api.isProtoValue(value) ? 'It may be your value' : 'It is not your value'}: look at it before you save again.`
}

/**
 * Writes a key. A write that fails looks at the key first: when it holds the value, an answer got lost on the way, and to
 * blame somebody else for the new revision would be wrong.
 */
export function useSaveKVKey(connectionId: string | undefined, bucket: string | undefined) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (write: KeyWrite) => {
      if (!connectionId || !bucket) throw new Error('No connection or bucket')
      try {
        const { revision } = await api.putKVKey(connectionId, bucket, write.key, write.value, write.expectedRevision, write.ttl, write.createOnly)
        return { revision, wasThere: false }
      } catch (error) {
        let entry: KVEntry | null
        try {
          entry = await api.getKVKey(connectionId, bucket, write.key)
        } catch (readError) {
          if (!isKeyNotFound(readError)) throw error
          entry = null
        }
        if (entry && holds(entry, write)) return { revision: entry.revision, wasThere: true }
        throw isOutcomeUnknown(error) ? new Error(describeLostWrite(write, entry)) : error
      }
    },
    onSuccess: ({ revision, wasThere }, { key }) => {
      toast.success(wasThere ? `Key "${key}" holds your value already (revision ${revision})` : `Key "${key}" saved (revision ${revision})`)
      void queryClient.invalidateQueries({ queryKey: kvKeys.key(connectionId, bucket, key) })
      keyChanged(queryClient, connectionId!, bucket!, { key, operation: 'put' })
    },
    onError: (error: Error, { key }) => {
      toast.error(describeFailure('save key', error))
      // A refused write usually means the value moved on; load it so the user can see and rebase on it.
      void queryClient.invalidateQueries({ queryKey: kvKeys.key(connectionId, bucket, key) })
      void queryClient.invalidateQueries({ queryKey: kvKeys.lists(connectionId, bucket) })
    },
  })
}
