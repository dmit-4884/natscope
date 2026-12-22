import { useMemo } from 'react'
import { resolveMapping } from '@/shared/domain/resolveMapping'
import { useMappingItems } from './useMappingQueries'

/** Whether the list of mappings is there to look a subject up in. */
export type MappingLookup = 'loading' | 'failed' | 'ready'

/** The mapping that types a subject, resolved the way the server does it. An absent mapping means something in the `ready` state only. */
export function useSubjectMapping(subject: string | null) {
  const { data: mappings, isFetching, error, refetch } = useMappingItems()
  const mapping = useMemo(
    () => (subject && mappings ? resolveMapping(subject, mappings) : null),
    [subject, mappings],
  )
  const lookup: MappingLookup = mappings ? 'ready' : isFetching ? 'loading' : 'failed'

  return {
    mapping,
    messageType: mapping?.messageType ?? null,
    sourceId: mapping?.sourceId ?? null,
    framing: mapping?.framing,
    pinnedFingerprint: mapping?.pinnedFingerprint,
    lookup,
    lookupError: error,
    retryLookup: refetch,
  }
}
