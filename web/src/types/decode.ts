export type FramingKindName = 'none' | 'grpc' | 'confluent' | 'varint_delimited' | 'custom'

export interface Framing {
  kind: FramingKindName
  schemaId: number
  prefix: Uint8Array
  suffix: Uint8Array
}

export type WireTypeName = 'varint' | 'fixed64' | 'bytes' | 'group' | 'fixed32'

/**
 * How much of a payload its decoded form tells: `partial` lacks what the notes name, `mismatch` is a payload of another
 * type, `failed` had nothing to decode with.
 */
export type DecodeStatus = 'complete' | 'partial' | 'mismatch' | 'failed'

export type DecodeIssueKind = 'unknown_field' | 'wrong_type' | 'invalid_value' | 'unresolved_any'

/** A value the decoded form does not tell the way its producer meant it. */
export interface DecodeIssue {
  kind: DecodeIssueKind
  /** The field; for an unknown field the message holding it, empty for the top level. */
  path: string
  number: number
  wireType: WireTypeName
  size: number
  detail: string
}

export interface DecodeNotes {
  status: DecodeStatus
  /** Subject pattern of the mapping that gave the type; undefined when no mapping did. */
  mappingPattern?: string
  /** Where in the payload reading stopped; the payload size when it did not. */
  validBytes: number
  /** The first of `issueCount`. */
  issues: DecodeIssue[]
  issueCount: number
  /** Wrapper of the payload: the detected one of a detected type, else the one the mapping should name. */
  framing?: Framing
}

/** The decoded side of a payload, with the field names of the messages API. */
export interface DecodedPayload {
  /** Parsed JSON, or the text of a preview when the server cut it. Any JSON value, `false` and `null` too; undefined when nothing decoded. */
  decoded?: unknown
  decoded_type?: string
  decoded_source_id?: string
  decoded_auto?: boolean
  decode_error?: string
  decode_notes?: DecodeNotes
}
