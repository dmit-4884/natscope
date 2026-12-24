import type { KVProtoValue } from '@/api/management'
import type { KVEntry } from '@/types/management'
import { decodeBase64ToText } from '@/utils/base64'
import type { KVProtoTarget } from './useKVProtoTarget'

/** An edited value that is not saved yet, with the revision the edit started from. */
export interface KeyDraft {
  /** Exact, with the line breaks a <textarea> does not show. */
  value: string
  revision?: number
}

export interface NewKey {
  name: string
  value: string
  ttl: string
}

export const EMPTY_KEY: NewKey = { name: '', value: '', ttl: '' }

/** Text to edit, or null for a binary value: saving it as text would change its bytes. */
export function editableValue(entry: KVEntry, asProto: boolean): string | null {
  if (!asProto) return decodeBase64ToText(entry.value)
  return entry.decoded?.data === undefined ? '{}' : JSON.stringify(entry.decoded.data, null, 2)
}

/** What to send for an edited text: the text itself, or JSON the server encodes. */
export function storedValue(target: KVProtoTarget | null, text: string): string | KVProtoValue {
  if (!target) return text
  const { messageType, sourceId, framing, pinnedFingerprint } = target
  return { messageType, sourceId, framing, fingerprint: pinnedFingerprint, json: text }
}
