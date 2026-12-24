import { AccessDeniedError, isDenied } from '@/shared/domain/access'
import type { MessageHeaders } from '@/types/messages'
import { decodeBase64ToBytes, encodeBytesToBase64 } from '@/utils/base64'
import { toMessageHeaders, toWireHeaders } from '@/utils/messageHeaders'
import { durToMillis, millisToDur } from '@/utils/timestamp'
import { toAccessCheck } from './access'
import { framingToProto, type Framing } from './framing'
import { publishClient } from './grpc/clients'

export interface PublishRequest {
  connection_id: string
  subject: string
  subject_pattern?: string
  message_type?: string
  source_id?: string
  schema_fingerprint?: string
  framing?: Framing
  /** The JSON body as text; null publishes without a body (counter increments). */
  data: string | null
  /** The payload byte for byte, base64; `data` then only tells the publish history what it was. */
  raw_base64?: string
  headers?: MessageHeaders
  /** The stream the message is meant for; the server refuses it when another one takes the subject. */
  stream: string
  /** The stream confirms nothing, so there is no ack to wait for. */
  without_ack?: boolean
  /** Type, source, schema and framing are those of the mapping; the server refuses the message when that is another by now. */
  from_mapping: boolean
}

export interface PublishResponse {
  stream?: string
  sequence?: number
  duplicate?: boolean
  counter_value?: string
  /** Why the message, published all the same, is missing from the publish history. */
  history_error?: string
}

export interface ValidationResult {
  valid: boolean
  violations?: ValidationViolation[]
  error?: string
}

interface ValidationViolation {
  field_path: string
  message: string
  rule_id?: string
}

export interface ValidateJSONRequest {
  message_type: string
  source_id: string
  schema_fingerprint?: string
  /** The message as JSON text. */
  data: string
}

const rawBytes = (base64: string | undefined) => (base64 === undefined ? undefined : decodeBase64ToBytes(base64))

export async function publishMessage(request: PublishRequest): Promise<PublishResponse> {
  const response = await publishClient.publishMessage({
    connectionId: request.connection_id,
    subject: request.subject,
    messageType: request.message_type || undefined,
    sourceId: request.source_id || undefined,
    schemaFingerprint: request.schema_fingerprint || undefined,
    data: request.data ?? '',
    raw: rawBytes(request.raw_base64),
    headers: toWireHeaders(request.headers),
    subjectPattern: request.subject_pattern || undefined,
    framing: framingToProto(request.framing),
    stream: request.stream,
    core: request.without_ack ?? false,
    fromMapping: request.from_mapping,
  })
  if (response.error) {
    throw new Error(response.error)
  }
  return {
    stream: response.stream || undefined,
    sequence: Number(response.sequence) || undefined,
    duplicate: response.duplicate || false,
    counter_value: response.counterValue,
    history_error: response.historyError || undefined,
  }
}

export interface CorePublishRequest {
  connection_id: string
  subject: string
  data: string
  raw_base64?: string
  headers?: MessageHeaders
  message_type?: string
  source_id?: string
  schema_fingerprint?: string
  framing?: Framing
}

export async function publishCoreMessage(request: CorePublishRequest): Promise<void> {
  const response = await publishClient.publishMessage({
    connectionId: request.connection_id,
    subject: request.subject,
    data: request.data,
    headers: toWireHeaders(request.headers),
    messageType: request.message_type || undefined,
    sourceId: request.source_id || undefined,
    schemaFingerprint: request.schema_fingerprint || undefined,
    framing: framingToProto(request.framing),
    raw: rawBytes(request.raw_base64),
    core: true,
  })
  if (!response.error) return
  const access = toAccessCheck(response.access)
  if (access && isDenied(access)) throw new AccessDeniedError(response.error, access)
  throw new Error(response.error)
}

export interface RequestMessageRequest {
  connection_id: string
  subject: string
  data: string
  headers?: MessageHeaders
  message_type?: string
  source_id?: string
  schema_fingerprint?: string
  framing?: Framing
  timeout_ms?: number
  /** Type, source, schema and framing are those of the mapping; the server refuses the request when that is another by now. */
  from_mapping: boolean
}

export interface RequestReply {
  subject: string
  data_base64: string
  size: number
  headers?: MessageHeaders
  duration_ms: number
  /** The stream that collects the subject and stored the request. */
  stored_in?: string
  /** No service answered: this is only the receipt of that stream. */
  is_receipt: boolean
}

export async function requestMessage(request: RequestMessageRequest, signal?: AbortSignal): Promise<RequestReply> {
  const response = await publishClient.requestMessage({
    connectionId: request.connection_id,
    subject: request.subject,
    data: request.data,
    headers: toWireHeaders(request.headers),
    messageType: request.message_type || undefined,
    sourceId: request.source_id || undefined,
    schemaFingerprint: request.schema_fingerprint || undefined,
    framing: framingToProto(request.framing),
    timeout: millisToDur(request.timeout_ms),
    fromMapping: request.from_mapping,
  }, { signal })
  return {
    subject: response.subject,
    data_base64: encodeBytesToBase64(response.data),
    size: response.data.length,
    headers: toMessageHeaders(response.headers),
    duration_ms: durToMillis(response.duration) ?? 0,
    stored_in: response.storedIn || undefined,
    is_receipt: response.isReceipt,
  }
}

export async function validateJSON(request: ValidateJSONRequest): Promise<ValidationResult> {
  const response = await publishClient.validateJson({
    messageType: request.message_type,
    sourceId: request.source_id,
    schemaFingerprint: request.schema_fingerprint || undefined,
    data: request.data,
  })
  const result = response.result
  return {
    valid: result?.valid ?? false,
    violations: result?.violations?.map(v => ({
      field_path: v.fieldPath,
      message: v.message,
      rule_id: v.constraintId || undefined,
    })),
    error: result?.error,
  }
}
