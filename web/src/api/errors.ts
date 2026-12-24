/**
 * The single translation layer between server errors and the UI.
 *
 * The backend reports failures over two independent detail channels, and every
 * consumer in the app reads them through this module rather than poking at
 * `ConnectError.details` directly:
 *
 * - `google.rpc.ErrorInfo.reason` — domain failures (`NATS_STREAM_NOT_FOUND`,
 *   `CONNECTION_NAME_IN_USE`, …), attached by `internal/transports/grpc/helpers`.
 * - `io.altessa.badrequest.v1.BadRequest` — request-validation failures, one
 *   `FieldViolation` per broken rule, each carrying a canonical reason code
 *   produced by `internal/transports/grpc/reasoncodes`.
 */

import { ConnectError, Code } from '@connectrpc/connect'

import { DomainError } from '@/shared'
import { AccessDeniedError, describePermission, type AccessCheck } from '@/shared/domain/access'
import { ErrorInfoSchema } from '../gen/google/rpc/error_details_pb'
import { BadRequestSchema } from '../gen/io/altessa/badrequest/v1/badrequest_pb'
import { noAnswerOf } from './grpc/noAnswer'

/** A single field-level validation failure reported by the server. */
export interface ValidationViolation {
  /** Dotted path of the offending field; empty for message-level (cross-field) rules. */
  fieldPath: string
  /** Canonical reason code from the backend catalog; empty when a rule maps to none. */
  code: string
  /** Server-supplied description of what the rule expected. */
  message: string
}

/**
 * Domain reason codes (`ErrorInfo.reason`) -> human-readable labels. Covers every
 * code the backend emits, from the central table in
 * `internal/transports/grpc/helpers/errors.go` and the per-handler `NewStatus`
 * calls. A code absent here falls back to the server's own message: for some codes it says more than any label could,
 * such as which server refused the connection or what is wrong with the request.
 */
const DOMAIN_REASON_LABELS: Record<string, string> = {
  // NATS
  NATS_PERMISSION_VIOLATION: 'Permission denied',
  NATS_AUTHORIZATION_VIOLATION: 'NATS rejected the connection credentials',
  NATS_TIMEOUT: 'NATS did not answer in time',
  NATS_NO_RESPONDERS: 'No responders on this subject',
  NATS_CONNECTION_CLOSED: 'The connection to NATS is down',
  NATS_STREAM_NOT_FOUND: 'Stream not found',
  NATS_STREAM_NAME_IN_USE: 'Stream name already in use',
  NATS_CONSUMER_NOT_FOUND: 'Consumer not found',
  NATS_CONSUMER_EXISTS: 'A consumer with this name already exists with a different configuration',
  NATS_JETSTREAM_NOT_ENABLED: 'JetStream not enabled',
  NATS_MSG_NOT_FOUND: 'Message not found',
  NATS_MSG_DELETE_DENIED: 'Message deletion is disabled on this stream',
  NATS_WORKQUEUE_CONSUMER_NOT_ALLOWED: 'Cannot read a WorkQueue stream this way — messages would be consumed',
  NATS_BUCKET_NOT_FOUND: 'Bucket not found',
  NATS_BUCKET_EXISTS: 'Bucket already exists',
  NATS_KEY_NOT_FOUND: 'Key not found',
  NATS_NO_KEYS: 'No keys found',
  NATS_OBJECT_NOT_FOUND: 'Object not found',
  NATS_OBJECT_EXISTS: 'Object already exists',
  NATS_NO_OBJECTS: 'No objects found',
  NATS_STREAM_PURGE_DENIED: 'Purging is disabled on this stream',
  NATS_BUCKET_TYPE_MISMATCH: 'This stream is not a KV or Object Store bucket',
  NATS_OBJECT_BUCKET_CAPACITY_EXCEEDED: "The object does not fit within the bucket's size limit",
  NATS_OBJECT_TOO_LARGE: 'The object is too large to download here',
  NATS_OBJECT_LINK_TO_BUCKET: 'This entry links to a whole bucket, not a single object',
  LIVE_CONNECTION_LOST: 'The NATS connection was replaced; reconnecting the live stream',
  LIVE_CONSUMER_STALLED: 'The live stream stopped because the page stopped reading it',
  // Connections
  CONNECTION_NOT_FOUND: 'Connection not found',
  CONNECTION_SECRETS_MISSING: 'The credentials of this connection are lost. Enter them again in its settings',
  CONNECTION_NAME_ALREADY_IN_USE: 'Connection name already in use',
  CLI_CONTEXTS_HOST_DISABLED: "Other machines may reach this Natscope, so it does not read this host's nats CLI contexts: upload the files instead",
  CONNECTION_READ_ONLY: 'This connection is read-only. Turn it off in the connection settings to make changes',
  CONNECTION_NAME_REQUIRED: 'Connection name is required',
  CONNECTION_URL_INVALID: 'A server URL is invalid',
  CONNECTION_LABEL_INVALID: 'A label is at most 16 characters, without control characters, in one of the offered colors',
  CONNECTION_URL_CREDENTIALS_MIXED:
    'Server URLs embed different credentials — use one set, or move them to the auth fields',
  CONNECTION_URL_CREDENTIALS_CONFLICT:
    'Credentials are set both in the server URL and in the auth fields — keep only one',
  // Proto
  PROTO_MESSAGE_NOT_FOUND: 'Proto message type not found',
  PROTO_TYPE_NOT_FOUND: 'Proto type not found',
  PROTO_DESCRIPTOR_NOT_FOUND: 'Proto descriptor not found',
  PROTO_SOURCE_NOT_FOUND: 'Proto source not found',
  PROTO_SOURCE_NAME_ALREADY_IN_USE: 'Proto source name already in use',
  PROTO_REF_NOT_FOUND: 'Tag, branch, label or commit not found',
  BSR_NOT_FOUND: 'Not found in the Buf Schema Registry',
  BSR_ACCESS_DENIED: 'The Buf Schema Registry denied access — check the token',
  BSR_UNAVAILABLE: 'The Buf Schema Registry is unavailable',
  NO_PROTO_SOURCES: 'No proto sources configured',
  MESSAGE_TYPE_NOT_IN_SOURCE: 'Message type is not in this source',
  SCHEMA_CONFLICT: 'Schema conflict',
  // Mappings
  MAPPING_NOT_FOUND: 'Mapping not found',
  MAPPING_PATTERN_ALREADY_IN_USE: 'Pattern is already mapped',
  MAPPING_SOURCE_NOT_FOUND: 'Mapping source not found',
  MAPPING_SOURCE_DISABLED: 'Mapping source is disabled',
  MAPPING_SOURCE_ID_REQUIRED: 'Mapping source is required',
  MAPPING_SELECTION_MISSING: 'Mapping selection is missing',
  MAPPING_DESCRIPTOR_MISSING: 'Mapping descriptor is missing',
  MAPPING_PATTERN_REQUIRED: 'Subject pattern is required',
  MAPPING_MESSAGE_TYPE_REQUIRED: 'Message type is required',
  MAPPING_DUPLICATE_IN_BATCH: 'The same pattern and source appear more than once',
  // Templates, settings, live, workspace
  MESSAGE_TEMPLATE_NOT_FOUND: 'Message template not found',
  MESSAGE_TEMPLATE_NAME_REQUIRED: 'Template name is required',
  SETTINGS_NOT_FOUND: 'Settings not found',
  LIVE_NO_SUBSCRIPTIONS: 'No live subscriptions could be created',
  WORKSPACE_INVALID_FILE: 'Invalid workspace file',
  WORKSPACE_UNKNOWN_SECTION: 'Unknown workspace section',
  WORKSPACE_SECTION_INVALID: 'Invalid workspace section payload',
  // Generic
  NOT_FOUND: 'Not found',
  DUPLICATE_ENTITY: 'Already exists',
  INVALID_LIST_CURSOR: 'Invalid list cursor',
  PERMISSION_DENIED: 'Permission denied',
  UNAUTHORIZED: 'Not authenticated',
  DEADLINE_EXCEEDED: 'Request timed out',
  CANCELED: 'Request canceled',
  INTERNAL: 'Internal error',
}

const NATS_PERMISSION_REASON = 'NATS_PERMISSION_VIOLATION'
const ACCESS_OPERATION_KEY = 'operation'
const ACCESS_SUBJECT_KEY = 'subject'

const NATS_API_ERROR_REASON = 'NATS_API_ERROR'
const NATS_API_ERROR_CODE_KEY = 'err_code'
const NATS_API_ERROR_WRONG_LAST_SEQUENCE = '10071'
export const NATS_API_ERROR_SUBJECTS_OVERLAP = '10065'

const NATS_API_ERROR_CODE_LABELS: Record<string, string> = {
  [NATS_API_ERROR_WRONG_LAST_SEQUENCE]:
    'The value changed since you loaded it — reload it and reapply your change',
  [NATS_API_ERROR_SUBJECTS_OVERLAP]: 'Subjects overlap with an existing stream',
}

/**
 * Validation reason codes (`FieldViolation.code`) -> labels. Mirrors the catalog
 * in `internal/transports/grpc/reasoncodes`; the required family is dynamic
 * (`<FIELD_NAME>_REQUIRED`) and is matched by suffix instead.
 */
const VALIDATION_REASON_LABELS: Record<string, string> = {
  INVALID_MIN_LENGTH_OR_VALUE: 'Below the allowed minimum',
  INVALID_MAX_LENGTH_OR_VALUE: 'Above the allowed maximum',
  INVALID_FORMAT_UUID: 'Must be a valid UUID',
  INVALID_FORMAT_EMAIL: 'Must be a valid email address',
  INVALID_FORMAT_REGEX: 'Does not match the required format',
  INVALID_FORMAT_URL: 'Must be a valid URL',
  INVALID_ENUM_VALUE: 'Not one of the allowed values',
  INVALID_RANGE: 'Outside the allowed range',
  MUTUALLY_EXCLUSIVE_FIELDS: 'These fields cannot be used together',
  REQUIRED: 'This field is required',
}

/** Suffix the backend appends to a screaming-snake field name for required rules. */
const REQUIRED_SUFFIX = '_REQUIRED'

/** The codes whose message quotes the rule itself, such as a regular expression or the numbers of an enum. */
const WORDLESS_CODES = new Set(['INVALID_FORMAT_REGEX', 'INVALID_ENUM_VALUE'])

/** Used when a violation carries neither a message nor a known code. */
const GENERIC_VIOLATION_LABEL = 'Invalid value'

/** gRPC code -> human-readable label. */
const CODE_LABELS: Partial<Record<Code, string>> = {
  [Code.PermissionDenied]: 'Permission denied',
  [Code.NotFound]: 'Not found',
  [Code.AlreadyExists]: 'Already exists',
  [Code.Unavailable]: 'Service unavailable',
  [Code.DeadlineExceeded]: 'Request timed out',
  [Code.Unauthenticated]: 'Not authenticated',
  [Code.InvalidArgument]: 'Invalid request',
  [Code.Internal]: 'Internal error',
  [Code.ResourceExhausted]: 'Rate limited',
}

/** Semantic domain reason code from a ConnectError's ErrorInfo detail. */
export function getErrorReason(error: unknown): string | null {
  if (!(error instanceof ConnectError)) return null

  for (const info of error.findDetails(ErrorInfoSchema)) {
    if (info.reason) return info.reason
  }
  return null
}

/**
 * Every field violation from a ConnectError's BadRequest detail; empty for an
 * error that is not a validation failure.
 */
export function getValidationViolations(error: unknown): ValidationViolation[] {
  if (!(error instanceof ConnectError)) return []

  return error.findDetails(BadRequestSchema).flatMap(bad =>
    bad.fieldViolations.map(violation => ({
      fieldPath: violation.fieldPath ?? '',
      code: violation.code ?? '',
      message: violation.message ?? '',
    }))
  )
}

/** True when the server rejected the request with at least one field violation. */
export function isValidationError(error: unknown): boolean {
  return getValidationViolations(error).length > 0
}

/**
 * Violations keyed by field path, ready to bind to form fields. Message-level
 * rules carry no field path and are absent here — render those from
 * {@link getValidationViolations}. The first violation per field wins.
 */
export function getFieldErrors(error: unknown): Record<string, string> {
  const fieldErrors: Record<string, string> = {}

  for (const violation of getValidationViolations(error)) {
    if (violation.fieldPath && !(violation.fieldPath in fieldErrors)) {
      fieldErrors[violation.fieldPath] = describeViolationDetail(violation)
    }
  }
  return fieldErrors
}

/** Human-readable rendering of a single violation, field name included. */
export function describeViolation(violation: ValidationViolation): string {
  const field = humanizeFieldPath(violation.fieldPath)
  const detail = describeViolationDetail(violation)
  return field ? `${field}: ${detail}` : capitalize(detail)
}

/** Human-readable message from any error (ConnectError, Error, unknown). */
export function getErrorMessage(error: unknown): string {
  if (error instanceof DomainError) {
    return getErrorMessage(error.reason ?? new Error(error.message))
  }

  if (error instanceof ConnectError) {
    const noAnswer = noAnswerOf(error)
    if (noAnswer) return noAnswer.message

    const denial = getAccessDenial(error)
    if (denial) return `Permission denied: the NATS user may not ${describePermission(denial)}`

    const reason = getErrorReason(error)
    if (reason && DOMAIN_REASON_LABELS[reason]) {
      return DOMAIN_REASON_LABELS[reason]
    }

    const apiErrorLabel = labelForNatsAPIError(error)
    if (apiErrorLabel) return apiErrorLabel

    // The status message of a validation failure is always the bare
    // "Validation Failed"; the per-field detail is the only usable text.
    const violations = getValidationViolations(error)
    if (violations.length > 0) {
      return summarizeViolations(violations)
    }

    // Fall back to server message, stripping the [code] prefix Connect prepends.
    const serverMessage = stripNatsPrefix(stripErrorCodePrefix(error.message ?? ''))
    if (serverMessage) return capitalize(serverMessage)

    // Fall back to code label
    return CODE_LABELS[error.code] || `Error: ${Code[error.code]}`
  }

  if (error instanceof Error) {
    return error.message
  }

  return String(error)
}

/**
 * True for a write that may have been carried out all the same: its answer was lost, or NATS kept silent about it. To say
 * that it failed would be a guess.
 */
export function isOutcomeUnknown(error: unknown): boolean {
  const noAnswer = noAnswerOf(error)
  return noAnswer ? noAnswer.mayHaveRun : isErrorCode(error, Code.DeadlineExceeded)
}

/** True when nobody answered: natscope is down, NATS is, or the way to them. Such a call is worth another try later. */
export function isLinkError(error: unknown): boolean {
  return noAnswerOf(error) !== null || isErrorCode(error, Code.Unavailable) || isErrorCode(error, Code.DeadlineExceeded)
}

/** What to say about a write that failed; `action` completes "failed to", such as `delete stream`. */
export function describeFailure(action: string, error: unknown): string {
  if (!isOutcomeUnknown(error)) return `Failed to ${action}: ${getErrorMessage(error)}`
  const silent = noAnswerOf(error) ? 'Natscope' : 'NATS'
  return `${silent} did not answer, so it is unknown whether the request to ${action} went through. Check the current state before you repeat it.`
}

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

/** Drops the `nats: ` prefix the NATS client puts on its error text. */
function stripNatsPrefix(message: string): string {
  return message.replace(/^nats:\s*/i, '')
}

/** Drops the `[code]` prefix Connect prepends to a status message. */
export function stripErrorCodePrefix(message: string): string {
  return message.replace(/^\[\w+]\s*/, '')
}

/**
 * The permission the NATS server refused, from a refused publish (AccessDeniedError) or a
 * NATS_PERMISSION_VIOLATION status; null for any other error.
 */
export function getAccessDenial(error: unknown): AccessCheck | null {
  if (error instanceof AccessDeniedError) return error.access
  if (!(error instanceof ConnectError)) return null

  for (const info of error.findDetails(ErrorInfoSchema)) {
    if (info.reason !== NATS_PERMISSION_REASON) continue
    const subject = info.metadata?.[ACCESS_SUBJECT_KEY]
    if (!subject) return null
    const operation = info.metadata[ACCESS_OPERATION_KEY] === 'subscribe' ? 'subscribe' : 'publish'
    return { status: 'denied', operation, subject }
  }
  return null
}

/** True if error is a specific gRPC code. */
export function isErrorCode(error: unknown, code: Code): boolean {
  return error instanceof ConnectError && error.code === code
}

/** The JetStream API error code (`err_code`) the server attached to a failure; null when there is none. */
export function getNatsApiErrorCode(error: unknown): string | null {
  if (!(error instanceof ConnectError)) return null
  for (const info of error.findDetails(ErrorInfoSchema)) {
    if (info.reason !== NATS_API_ERROR_REASON) continue
    return info.metadata?.[NATS_API_ERROR_CODE_KEY] || null
  }
  return null
}

function labelForNatsAPIError(error: ConnectError): string {
  for (const info of error.findDetails(ErrorInfoSchema)) {
    if (info.reason !== NATS_API_ERROR_REASON) continue

    const code = info.metadata?.[NATS_API_ERROR_CODE_KEY]
    if (code && code in NATS_API_ERROR_CODE_LABELS) return NATS_API_ERROR_CODE_LABELS[code]
  }
  return ''
}

/** The detail half of a violation: what was wrong, without naming the field. */
function describeViolationDetail(violation: ValidationViolation): string {
  if (WORDLESS_CODES.has(violation.code)) return labelForValidationCode(violation.code)
  // protovalidate starts each of its sentences with "value".
  const message = violation.message.replace(/^value /, '')
  return message || labelForValidationCode(violation.code) || GENERIC_VIOLATION_LABEL
}

/** Label for a validation reason code, including the dynamic required family. */
function labelForValidationCode(code: string): string {
  if (!code) return ''
  if (code in VALIDATION_REASON_LABELS) return VALIDATION_REASON_LABELS[code]
  if (code.endsWith(REQUIRED_SUFFIX)) return VALIDATION_REASON_LABELS.REQUIRED
  return ''
}

/** One line for a toast: the first violation, plus a count of the rest. */
function summarizeViolations(violations: ValidationViolation[]): string {
  const [first, ...rest] = violations
  const summary = describeViolation(first)
  return rest.length > 0 ? `${summary} (+${rest.length} more)` : summary
}

/** The fields whose name on the screen differs from that in the request. */
const FIELD_LABELS: Record<string, string> = {
  urls: 'Server URL',
  opt_start_seq: 'Start sequence',
  max_msgs: 'Max messages',
  max_msgs_per_subject: 'Max messages per subject',
  max_msg_size: 'Max message size',
  num_replicas: 'Replicas',
  duplicates: 'Duplicate window',
  back_off: 'Backoff',
  max_request_batch: 'Max batch',
  max_request_max_bytes: 'Max bytes',
  max_request_expires: 'Max expires',
  limit_marker_ttl: 'Key TTL marker',
}

/** "items[2].start_seq" -> "Start seq"; empty for message-level rules. */
function humanizeFieldPath(fieldPath: string): string {
  const leaf = fieldPath.split('.').pop() ?? ''
  const name = leaf.replace(/\[.+\]/g, '')
  if (name in FIELD_LABELS) return FIELD_LABELS[name]
  const words = name.split('_').filter(Boolean)
  if (words.length === 0) return ''

  const [first, ...rest] = words
  return [first.charAt(0).toUpperCase() + first.slice(1), ...rest].join(' ')
}
