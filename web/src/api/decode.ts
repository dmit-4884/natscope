import { Code, ConnectError } from '@connectrpc/connect'
import { decodeBase64ToBytes } from '@/utils/base64'
import {
  DecodeIssueKind as PbIssueKind,
  DecodeStatus as PbDecodeStatus,
  WireType as PbWireType,
} from '../gen/types/proto/proto_codec_pb'
import type { DecodeResult as PbDecodeResult, WireField as PbWireField } from '../gen/types/proto/proto_codec_pb'
import type { DecodedPayload, DecodeIssueKind, DecodeStatus, Framing, WireTypeName } from '../types/decode'
import { framingFromProto, framingToProto } from './framing'
import { codecClient } from './grpc/clients'

const WIRE_TYPES: Record<PbWireType, WireTypeName> = {
  [PbWireType.UNSPECIFIED]: 'bytes',
  [PbWireType.VARINT]: 'varint',
  [PbWireType.FIXED64]: 'fixed64',
  [PbWireType.BYTES]: 'bytes',
  [PbWireType.GROUP]: 'group',
  [PbWireType.FIXED32]: 'fixed32',
}

const DECODE_STATUS: Record<PbDecodeStatus, DecodeStatus> = {
  [PbDecodeStatus.UNSPECIFIED]: 'failed',
  [PbDecodeStatus.COMPLETE]: 'complete',
  [PbDecodeStatus.PARTIAL]: 'partial',
  [PbDecodeStatus.MISMATCH]: 'mismatch',
  [PbDecodeStatus.FAILED]: 'failed',
}

const ISSUE_KINDS: Record<PbIssueKind, DecodeIssueKind> = {
  [PbIssueKind.UNSPECIFIED]: 'invalid_value',
  [PbIssueKind.UNKNOWN_FIELD]: 'unknown_field',
  [PbIssueKind.WRONG_TYPE]: 'wrong_type',
  [PbIssueKind.INVALID_VALUE]: 'invalid_value',
  [PbIssueKind.UNRESOLVED_ANY]: 'unresolved_any',
}

export function toDecodedPayload(result: PbDecodeResult | undefined): DecodedPayload {
  if (!result) return {}
  return {
    decoded: result.data ? (JSON.parse(result.data) as unknown) : undefined,
    decoded_type: result.messageType,
    decoded_source_id: result.sourceId,
    decoded_auto: result.auto || undefined,
    decode_error: result.error,
    decode_notes: {
      status: DECODE_STATUS[result.status],
      mappingPattern: result.mappingPattern || undefined,
      validBytes: result.validBytes,
      issues: result.issues.map((i) => ({
        kind: ISSUE_KINDS[i.kind],
        path: i.path,
        number: i.number,
        wireType: WIRE_TYPES[i.wireType],
        size: i.size,
        detail: i.detail,
      })),
      issueCount: result.issueCount,
      framing: result.framing && framingFromProto(result.framing),
    },
  }
}

export interface WireField {
  number: number
  wireType: WireTypeName
  offset: number
  length: number
  varint: bigint
  fixed: bigint
  bytes: Uint8Array
  text: string
  message: WireField[]
}

export interface WireDump {
  fields: WireField[]
  validBytes: number
  error?: string
}

/** Snapshot-pinned: caller must name the source (same FQN differs per source). */
export interface DecodeRequest {
  data_base64: string
  message_type: string
  source_id: string
  /** Empty uses the source's active schema. */
  schema_fingerprint?: string
  framing?: Framing
}

export async function decodeMessage(request: DecodeRequest): Promise<DecodedPayload> {
  if (!request.source_id) return { decode_error: 'The message type has no proto source' }
  try {
    const response = await codecClient.decodeMessage({
      data: decodeBase64ToBytes(request.data_base64),
      messageType: request.message_type,
      sourceId: request.source_id,
      fingerprint: request.schema_fingerprint || undefined,
      framing: framingToProto(request.framing),
    })
    return toDecodedPayload(response.result)
  } catch (error: unknown) {
    if (error instanceof ConnectError && error.code === Code.ResourceExhausted) {
      return { decode_error: 'Rate limited - too many requests' }
    }
    throw error
  }
}

function toWireField(f: PbWireField): WireField {
  return {
    number: f.number,
    wireType: WIRE_TYPES[f.wireType],
    offset: f.offset,
    length: f.length,
    varint: f.varint,
    fixed: f.fixed,
    bytes: f.bytes,
    text: f.text,
    message: f.message.map(toWireField),
  }
}

export async function decodeWire(dataBase64: string): Promise<WireDump> {
  const response = await codecClient.decodeWire({ data: decodeBase64ToBytes(dataBase64) })
  return { fields: response.fields.map(toWireField), validBytes: response.validBytes, error: response.error }
}

export interface TypeCandidate {
  sourceId: string
  sourceRevision: string
  messageType: string
  /** 0 to 100: mostly the share of bytes that decode as declared fields, plus how many of the fields are set. */
  score: number
  unknownBytes: number
  /** Wrapper found around the message; unset for a bare one. */
  framing?: Framing
  decoded: unknown
}

/** Ranks the message types of every enabled source by how well the payload decodes as each, best first. */
export async function detectMessageType(dataBase64: string, limit = 5): Promise<TypeCandidate[]> {
  const response = await codecClient.detectMessageType({ data: decodeBase64ToBytes(dataBase64), limit })
  return response.candidates.map((c) => ({
    sourceId: c.sourceId,
    sourceRevision: c.sourceRevision,
    messageType: c.messageType,
    score: c.score,
    unknownBytes: c.unknownBytes,
    framing: c.framing && framingFromProto(c.framing),
    decoded: JSON.parse(c.decoded) as unknown,
  }))
}
