import type { ExportFormat } from '@/contexts/settings'
import { readableHeaders } from '@/utils/messageHeaders'
import { sequenceLabel } from '@/shared/domain/sequence'
import type { Message } from '@/types/nats'
import { decodeBase64ToText } from '@/utils/base64'
import { ExactNumber, parseJson, stringifyJson } from '@/utils/json'
import { decodeProblems } from './decodeLoss'

export interface ExportSerializeOptions {
  format: ExportFormat
  includeMetadata: boolean
  includeHeaders: boolean
  includeDecoded: boolean
}

export interface ExportSerializer {
  mime: string
  extension: string
  begin: () => string
  chunk: (messages: Message[]) => string
  end: () => string
}

const MIME: Record<ExportFormat, string> = {
  json: 'application/json',
  ndjson: 'application/x-ndjson',
  csv: 'text/csv',
}

/** What `data` is: the JSON of the payload, the JSON form of a decoded Protobuf message, the text, or the bytes as base64. */
type PayloadEncoding = 'json' | 'protobuf' | 'text' | 'base64'

interface ExportedPayload {
  encoding: PayloadEncoding
  data: unknown
  /** What `data` does not tell of the payload, or why the payload did not decode at all. */
  decode_problems?: string[]
  /** The payload as stored, next to a `data` that does not tell all of it. */
  raw_base64?: string
}

/** The message was decoded, but its decoded form does not tell the whole payload. */
export function decodedInPart(msg: Message): boolean {
  return msg.decoded !== undefined && msg.decode_notes?.status === 'partial'
}

function exportPayload(msg: Message, options: ExportSerializeOptions): ExportedPayload {
  if (!options.includeDecoded) return storedPayload(msg)
  const problems = decodeProblems(msg)
  // An empty payload decodes to a message of defaults, which would look like one that was sent.
  if (msg.decoded === undefined || msg.data_size === 0) return { ...storedPayload(msg), ...(problems.length > 0 ? { decode_problems: problems } : {}) }
  if (!decodedInPart(msg)) return { encoding: 'protobuf', data: msg.decoded }
  return { encoding: 'protobuf', data: msg.decoded, decode_problems: problems, raw_base64: msg.data_base64 }
}

function storedPayload(msg: Message): ExportedPayload {
  const text = decodeBase64ToText(msg.data_base64)
  if (text === null) return { encoding: 'base64', data: msg.data_base64 }
  try {
    return { encoding: 'json', data: parseJson(text) }
  } catch {
    return { encoding: 'text', data: text }
  }
}

const isoTime = (ms: number) => new Date(ms).toISOString()

/** The time as spreadsheets read it: they take the T and the Z of ISO 8601 for text. */
const sheetTime = (ms: number) => isoTime(ms).replace('T', ' ').replace('Z', '')

/** The sequence as a JSON number with every digit. */
function exportSequence(msg: Message): number | ExactNumber {
  return msg.exact_sequence ? new ExactNumber(msg.exact_sequence) : msg.sequence
}

function formatMessage(msg: Message, options: ExportSerializeOptions): unknown {
  const payload = exportPayload(msg, options)
  // Bare payloads: JSON and text stand for themselves, bytes and what did not decode carry their marker.
  if (!options.includeMetadata && !options.includeHeaders) {
    return payload.encoding === 'base64' || payload.decode_problems ? payload : payload.data
  }
  return {
    ...(options.includeMetadata ? { sequence: exportSequence(msg), subject: msg.subject, timestamp: isoTime(msg.timestamp) } : {}),
    ...(options.includeHeaders && msg.headers ? { headers: readableHeaders(msg.headers) } : {}),
    ...payload,
    ...(payload.encoding === 'protobuf' ? { decoded_type: msg.decoded_type } : {}),
  }
}

function escapeCsvValue(value: string): string {
  // Guard against CSV formula injection: a leading =, +, - or @ makes
  // spreadsheet apps evaluate the cell as a formula. Prefix with a single
  // quote to force text; a plain number is no formula.
  const safe = /^[=+\-@\t\r]/.test(value) && !/^-?\d+(\.\d+)?$/.test(value) ? `'${value}` : value
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`
  }
  return safe
}

function csvRow(msg: Message, options: ExportSerializeOptions): string {
  const { encoding, data, decode_problems = [], raw_base64 = '' } = exportPayload(msg, options)
  const row: string[] = []
  if (options.includeMetadata) row.push(sequenceLabel(msg), escapeCsvValue(msg.subject), sheetTime(msg.timestamp))
  if (options.includeHeaders) row.push(escapeCsvValue(JSON.stringify(readableHeaders(msg.headers))))
  row.push(encoding, escapeCsvValue(encoding === 'json' || encoding === 'protobuf' ? stringifyJson(data) : String(data)))
  if (options.includeDecoded) row.push(escapeCsvValue(decode_problems.join('; ')), raw_base64)
  return row.join(',')
}

function csvHeader(options: ExportSerializeOptions): string {
  const headers: string[] = []
  if (options.includeMetadata) headers.push('sequence', 'subject', 'time_utc')
  if (options.includeHeaders) headers.push('headers')
  headers.push('encoding', 'data')
  if (options.includeDecoded) headers.push('decode_problems', 'raw_base64')
  return headers.join(',')
}

function indentJson(item: unknown): string {
  return '  ' + stringifyJson(item, 2).replace(/\n/g, '\n  ')
}

export function createExportSerializer(options: ExportSerializeOptions): ExportSerializer {
  const base = { mime: MIME[options.format], extension: options.format }
  let wroteAny = false

  switch (options.format) {
    case 'json':
      return {
        ...base,
        begin: () => '[',
        chunk: (messages) => {
          if (messages.length === 0) return ''
          const body = messages.map((msg) => indentJson(formatMessage(msg, options))).join(',\n')
          const lead = wroteAny ? ',\n' : '\n'
          wroteAny = true
          return `${lead}${body}`
        },
        end: () => (wroteAny ? '\n]' : ']'),
      }
    case 'ndjson':
      return {
        ...base,
        begin: () => '',
        chunk: (messages) => messages.map((msg) => `${stringifyJson(formatMessage(msg, options))}\n`).join(''),
        end: () => '',
      }
    case 'csv':
      return {
        ...base,
        begin: () => `${csvHeader(options)}\n`,
        chunk: (messages) => messages.map((msg) => `${csvRow(msg, options)}\n`).join(''),
        end: () => '',
      }
  }
}
