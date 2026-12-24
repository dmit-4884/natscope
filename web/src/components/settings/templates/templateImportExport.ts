import type { MessageTemplate, TemplateInput } from '@/contexts/templates'
import { writeClipboard } from '@/utils/clipboard'
import { listsOfHeaders, readableHeaders } from '@/utils/messageHeaders'
import { headerNameError } from '@/components/streams/publish/headerValidation'
import { validateSubject } from '@/components/streams/config/streamConfigUtils'
import { datedFileName, downloadBlob } from '@/utils/download'
import { formatBytes, formatCount } from '@/utils/formatters'

const EXPORT_VERSION = 1

interface TemplateExportV1 {
  version: 1
  exportedAt: number
  templates: Array<{
    name: string
    subject: string
    messageType: string
    data: string
    /** A header with one value has it as a text, one with several as a list. */
    headers?: Record<string, string | string[]>
    wildcards?: string[]
  }>
}

export type ParsedImport =
  | { ok: true; templates: TemplateInput[] }
  | { ok: false; error: string }

/**
 * Build the on-disk export shape. IDs and timestamps are stripped — they're
 * machine-local and would just collide on re-import.
 */
function buildExport(templates: MessageTemplate[]): TemplateExportV1 {
  return {
    version: EXPORT_VERSION,
    exportedAt: Date.now(),
    templates: templates.map((t) => ({
      name: t.name,
      subject: t.subject,
      messageType: t.messageType,
      data: t.data,
      headers: t.headers && readableHeaders(t.headers),
      wildcards: t.wildcards,
    })),
  }
}

export const templatesToJson = (templates: MessageTemplate[]): string => JSON.stringify(buildExport(templates), null, 2)

export function exportToFile(templates: MessageTemplate[]): void {
  downloadBlob(
    templatesToJson(templates),
    datedFileName('natscope-templates', 'json'),
  )
}

export async function exportToClipboard(templates: MessageTemplate[]): Promise<void> {
  await writeClipboard(templatesToJson(templates))
}

export function parseImport(text: string): ParsedImport {
  if (!text.trim()) return { ok: false, error: 'Please paste JSON or upload a file.' }
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return { ok: false, error: 'Invalid JSON syntax.' }
  }
  if (!parsed || typeof parsed !== 'object') {
    return { ok: false, error: 'Expected an object with a "templates" array.' }
  }
  const obj = parsed as Record<string, unknown>
  if (obj.version !== EXPORT_VERSION) {
    return { ok: false, error: `Unsupported export version: ${String(obj.version)} (expected ${EXPORT_VERSION}).` }
  }
  if (!Array.isArray(obj.templates)) {
    return { ok: false, error: 'Missing "templates" array.' }
  }
  if (obj.templates.length === 0) return { ok: false, error: 'There are no templates in it.' }
  if (obj.templates.length > MAX_TEMPLATES) {
    return { ok: false, error: `${formatCount(obj.templates.length)} templates are too many at once; import up to ${formatCount(MAX_TEMPLATES)}.` }
  }
  const templates: TemplateInput[] = []
  for (const [i, raw] of obj.templates.entries()) {
    const error = templateError(raw)
    if (error) return { ok: false, error: `templates[${i}]${error}` }
    const { name, subject, messageType, data, headers, wildcards } = raw as TemplateExportV1['templates'][number]
    templates.push({ name, subject, messageType, data, headers: headers ? listsOfHeaders(headers) : undefined, wildcards: wildcards ?? undefined })
  }
  return { ok: true, templates }
}

/** What the server takes for each field. */
const MAX_TEMPLATES = 1000
const MAX_LENGTH = { name: 256, subject: 1024, messageType: 512, data: 1024 * 1024 } as const
const MAX_HEADERS = 100
const MAX_HEADER_VALUE = 4096
const MAX_WILDCARDS = 256
const MAX_FILE_BYTES = 32 * 1024 * 1024

/** What is wrong with a template of an import, starting with the place in it; null for nothing. */
function templateError(raw: unknown): string | null {
  if (!raw || typeof raw !== 'object') return ' is not an object.'
  const template = raw as Record<string, unknown>
  for (const [field, max] of Object.entries(MAX_LENGTH)) {
    const value = template[field]
    if (typeof value !== 'string') return `.${field} must be a string.`
    if ([...value].length > max) return `.${field} has ${formatCount([...value].length)} characters, and ${formatCount(max)} are the most.`
  }
  if (!(template.name as string).trim()) return '.name is required.'
  const subjectError = validateSubject(template.subject as string)
  if (subjectError) return `.subject: ${subjectError}`

  const { headers, wildcards } = template
  if (headers !== undefined && headers !== null) {
    if (typeof headers !== 'object' || Array.isArray(headers)) return '.headers must be an object.'
    const entries = Object.entries(headers as Record<string, unknown>)
    if (entries.length > MAX_HEADERS) return `.headers has more than ${MAX_HEADERS} entries.`
    for (const [key, value] of entries) {
      const place = `.headers["${key}"]`
      const values: unknown[] = Array.isArray(value) ? value : [value]
      if (values.length === 0 || !values.every((v) => typeof v === 'string')) return `${place} must be a string or a list of strings.`
      const nameError = key.trim() ? headerNameError({ key, value: '' }) : 'A header needs a name.'
      if (nameError) return `${place}: ${nameError}`
      const isWrong = (v: string) => v.length > MAX_HEADER_VALUE || /[\r\n]/.test(v)
      if ((values as string[]).some(isWrong)) return `${place} must be one line of up to ${formatCount(MAX_HEADER_VALUE)} characters.`
    }
  }
  if (wildcards !== undefined && wildcards !== null) {
    if (!Array.isArray(wildcards)) return '.wildcards must be an array.'
    if (wildcards.length > MAX_WILDCARDS) return `.wildcards has more than ${MAX_WILDCARDS} entries.`
    const wrong = wildcards.findIndex((value) => typeof value !== 'string')
    if (wrong >= 0) return `.wildcards[${wrong}] must be a string.`
  }
  return null
}

export async function parseImportFile(file: File): Promise<ParsedImport> {
  if (file.size > MAX_FILE_BYTES) {
    return { ok: false, error: `The file has ${formatBytes(file.size)}, and ${formatBytes(MAX_FILE_BYTES)} are the most.` }
  }
  return new Promise((resolve) => {
    const reader = new FileReader()
    reader.onload = (e) => resolve(parseImport((e.target?.result as string) ?? ''))
    reader.onerror = () => resolve({ ok: false, error: 'Failed to read file.' })
    reader.readAsText(file)
  })
}
