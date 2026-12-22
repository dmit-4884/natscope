import type { ExportFormat } from '@/contexts/settings'
import { sequenceLabel } from '@/shared/domain/sequence'
import type { Message } from '@/types/nats'
import { decodeBase64ToText } from '@/utils/base64'
import { ExactNumber, parseJson, stringifyJson } from '@/utils/json'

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
}

function exportPayload(msg: Message, options: ExportSerializeOptions): ExportedPayload {
  if (options.includeDecoded && msg.decoded) return { encoding: 'protobuf', data: msg.decoded }
  const text = decodeBase64ToText(msg.data_base64)
  if (text === null) return { encoding: 'base64', data: msg.data_base64 }
  try {
    return { encoding: 'json', data: parseJson(text) }
  } catch {
    return { encoding: 'text', data: text }
  }
}

/** The sequence as a JSON number with every digit. */
function exportSequence(msg: Message): number | ExactNumber {
  return msg.exact_sequence ? new ExactNumber(msg.exact_sequence) : msg.sequence
}

function formatMessage(msg: Message, options: ExportSerializeOptions): unknown {
  const payload = exportPayload(msg, options)
  // Bare payloads: JSON and text stand for themselves, bytes carry their marker.
  if (!options.includeMetadata && !options.includeHeaders) return payload.encoding === 'base64' ? payload : payload.data
  return {
    ...(options.includeMetadata ? { sequence: exportSequence(msg), subject: msg.subject, timestamp: msg.timestamp } : {}),
    ...(options.includeHeaders && msg.headers ? { headers: msg.headers } : {}),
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
  const { encoding, data } = exportPayload(msg, options)
  const row: string[] = []
  if (options.includeMetadata) row.push(sequenceLabel(msg), escapeCsvValue(msg.subject), String(msg.timestamp || ''))
  if (options.includeHeaders) row.push(escapeCsvValue(JSON.stringify(msg.headers ?? {})))
  row.push(encoding, escapeCsvValue(encoding === 'json' || encoding === 'protobuf' ? stringifyJson(data) : String(data)))
  return row.join(',')
}

function csvHeader(options: ExportSerializeOptions): string {
  const headers: string[] = []
  if (options.includeMetadata) headers.push('sequence', 'subject', 'timestamp')
  if (options.includeHeaders) headers.push('headers')
  headers.push('encoding', 'data')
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
