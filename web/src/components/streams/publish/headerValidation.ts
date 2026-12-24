const HEADER_NAME_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/

export function isValidHeaderName(key: string): boolean {
  return HEADER_NAME_RE.test(key)
}

/** Why a header cannot be sent as typed, or null. A row without a name and a value is not filled in yet. */
export function headerNameError({ key, value }: { key: string; value: string }): string | null {
  const name = key.trim()
  if (!name) return value.trim() ? 'Enter a name for this value.' : null
  return isValidHeaderName(name) ? null : `A header name has letters, digits and !#$%&'*+-.^_\`|~ only.`
}
