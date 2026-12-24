import { useMemo } from 'react'
import type { Framing } from '@/api/framing'
import { useSubjectMapping } from '@/contexts/mappings'
import type { KVDecodedValue } from '@/types/management'

export interface KVProtoTarget {
  messageType: string
  sourceId: string
  framing?: Framing
  /** Pattern of the matching mapping; unset for a detected type. */
  pattern?: string
  pinnedFingerprint?: string
}

/** Type a key's value encodes as: its $KV.<bucket>.<key> mapping, else the type detected in the stored value. */
export function useKVProtoTarget(bucket: string, key: string, decoded?: KVDecodedValue) {
  const { mapping, lookup, lookupError, retryLookup } = useSubjectMapping(bucket && key ? `$KV.${bucket}.${key}` : null)
  const auto = decoded?.auto ? decoded : undefined
  const target = useMemo((): KVProtoTarget | null => {
    if (mapping) return mapping
    return auto && lookup === 'ready' ? { messageType: auto.messageType, sourceId: auto.sourceId, framing: auto.notes.framing } : null
  }, [mapping, auto, lookup])
  return { target, lookup, lookupError, retryLookup }
}
