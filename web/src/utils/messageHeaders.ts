export function toMessageHeaders(headers: { name: string; values: string[] }[]): Record<string, string[]> | undefined {
  return headers.length > 0 ? Object.fromEntries(headers.map((h) => [h.name, h.values])) : undefined
}

/** The headers as people read them: a single value stands for itself, several stay a list. */
export function readableHeaders(headers: Record<string, string[]> | undefined): Record<string, string | string[]> {
  return Object.fromEntries(Object.entries(headers ?? {}).map(([name, values]) => [name, values.length === 1 ? values[0] : values]))
}
