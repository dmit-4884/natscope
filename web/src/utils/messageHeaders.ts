import { hasOwn } from './hasOwn'

export function toMessageHeaders(headers: { name: string; values: string[] }[]): Record<string, string[]> | undefined {
  return headers.length > 0 ? Object.fromEntries(headers.map((h) => [h.name, h.values])) : undefined
}

/** The headers as people read them: a single value stands for itself, several stay a list. */
export function readableHeaders(headers: Record<string, string[]> | undefined): Record<string, string | string[]> {
  return Object.fromEntries(Object.entries(headers ?? {}).map(([name, values]) => [name, values.length === 1 ? values[0] : values]))
}

/** The headers of a text written by readableHeaders. */
export function listsOfHeaders(headers: Record<string, string | string[]>): Record<string, string[]> {
  return Object.fromEntries(Object.entries(headers).map(([name, value]) => [name, typeof value === 'string' ? [value] : value]))
}

/** The headers a form holds, one row per value; rows without a name are left out. */
export function headersOfRows(rows: { key: string; value: string }[]): Record<string, string[]> {
  const headers: Record<string, string[]> = {}
  for (const { key, value } of rows) {
    const name = key.trim()
    if (name) (hasOwn(headers, name) ? headers[name] : (headers[name] = [])).push(value)
  }
  return headers
}

export function rowsOfHeaders(headers: Record<string, string[]> | undefined): { key: string; value: string }[] {
  return Object.entries(headers ?? {}).flatMap(([key, values]) => values.map((value) => ({ key, value })))
}

export function toWireHeaders(headers: Record<string, string[]> | undefined): { name: string; values: string[] }[] {
  return Object.entries(headers ?? {}).map(([name, values]) => ({ name, values }))
}
