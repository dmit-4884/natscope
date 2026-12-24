import { isJsonText, replaceInJson } from './jsonText'
import { toLocalInput } from './localTime'
import { randomUuid } from './uuid'

// Dynamic value templates for JSON editor
export interface Helper {
  name: string
  template: string
  description: string
  generate: () => string
  /** Stands for a number in JSON, unless it is in quotes. */
  isNumber?: boolean
}

export const helpers: Helper[] = [
  {
    name: 'UUID',
    template: '{{uuid}}',
    description: 'Random UUID v4',
    generate: randomUuid,
  },
  {
    name: 'Timestamp',
    template: '{{timestamp}}',
    description: 'ISO timestamp (UTC)',
    generate: () => new Date().toISOString(),
  },
  {
    name: 'Unix',
    template: '{{unix}}',
    description: 'Unix timestamp (seconds)',
    isNumber: true,
    generate: () => String(Math.floor(Date.now() / 1000)),
  },
  {
    name: 'Unix (ms)',
    template: '{{unix_ms}}',
    description: 'Unix timestamp (milliseconds)',
    isNumber: true,
    generate: () => String(Date.now()),
  },
  {
    name: 'Date',
    template: '{{date}}',
    description: 'Current local date YYYY-MM-DD',
    generate: () => toLocalInput(new Date()).slice(0, 10),
  },
  {
    name: 'Time',
    template: '{{time}}',
    description: 'Current local time HH:MM:SS',
    generate: () => new Date().toTimeString().split(' ')[0],
  },
  {
    name: 'Random Int',
    template: '{{random_int}}',
    description: 'Random integer 1-1000',
    isNumber: true,
    generate: () => String(Math.floor(Math.random() * 1000) + 1),
  },
  {
    name: 'Random String',
    template: '{{random_string}}',
    description: 'Random 8-char string',
    generate: () => Math.random().toString(36).substring(2, 10),
  },
]

/** The placeholders a text holds, such as {{uuid}} and {{$uuid}}. */
export function placeholdersIn(text: string): string[] {
  return helpers.flatMap(({ template }) => [template, template.replace('{{', '{{$')]).filter((placeholder) => text.includes(placeholder))
}

const HELPER = /\{\{(\$?)([a-z_]+)\}\}/g
const byName = new Map(helpers.map((helper) => [helper.template.slice(2, -2), helper]))

/**
 * Fills in the {{helpers}} of a text. In a JSON object or list one without quotes stands for a value: a number for the helpers that make one,
 * otherwise a string. {{$uuid}} has the same value everywhere; pass one `shared` object for texts that belong together, such
 * as the subject and the body. The placeholders in `keep` stay.
 */
export function processHelpers(text: string, shared: Record<string, string> = {}, keep: readonly string[] = []): string {
  if (!text.includes('{{')) return text
  const valueOf = (template: string, sign: string, name: string): string | undefined => {
    const helper = byName.get(name)
    if (!helper || keep.includes(template)) return undefined
    return sign ? (shared[template] ??= helper.generate()) : helper.generate()
  }
  const fill = (part: string) => part.replace(HELPER, (template, sign: string, name: string) => valueOf(template, sign, name) ?? template)
  // Alone, as in the value of a header, a helper is a text and gets no quotes.
  if (!/^\s*(?:\[|\{(?!\{))/.test(text) || !isJsonText(text)) return fill(text)
  const asValue = (template: string) =>
    template.replace(HELPER, (_, sign: string, name: string) => {
      const value = valueOf(template, sign, name)
      if (value === undefined) return template
      return byName.get(name)!.isNumber ? value : JSON.stringify(value)
    })
  return replaceInJson(text, asValue, fill)
}

/** What the JSON parser says about a text with its placeholders filled in, except the ones to `keep`. */
export function jsonSyntaxError(value: string, keep?: readonly string[]): string | null {
  if (!value.trim()) return null
  try {
    JSON.parse(processHelpers(value, undefined, keep))
    return null
  } catch (e) {
    return e instanceof Error ? e.message : 'Invalid JSON'
  }
}
