import type { z } from 'zod'

export type ParsedJson<T> = { value: T; error?: undefined } | { value?: undefined; error: string }

type Issue = z.core.$ZodIssue

function fieldName(path: PropertyKey[]): string {
  return path.reduce<string>((name, part) => (typeof part === 'number' ? `${name}[${part}]` : name ? `${name}.${String(part)}` : String(part)), '')
}

const TYPE_NAMES: Record<string, string> = {
  array: 'an array',
  boolean: 'true or false',
  number: 'a number',
  object: 'an object',
  record: 'an object',
  string: 'a string',
}

function describeIssue(issue: Issue): string {
  const field = fieldName(issue.path)
  const subject = field ? `"${field}"` : 'The value'
  switch (issue.code) {
    case 'unrecognized_keys': {
      const keys = issue.keys.map((key) => `"${fieldName([...issue.path, key])}"`)
      return `Unknown ${keys.length > 1 ? 'fields' : 'field'} ${keys.join(', ')}`
    }
    case 'invalid_value':
      return `${subject} must be one of: ${issue.values.map(String).join(', ')}`
    case 'invalid_type':
      return `${subject} must be ${TYPE_NAMES[issue.expected] ?? issue.expected}`
    default:
      return `${subject} ${issue.message}`
  }
}

/**
 * Reads a config typed as JSON. A field or a value the schema does not know is an error that names it, and so is a field
 * of `locked`, which holds the values the text cannot change.
 */
export function parseJsonConfig<T>(text: string, schema: z.ZodType<T>, locked: Record<string, unknown> = {}): ParsedJson<T> {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (error) {
    return { error: `JSON Error: ${(error as Error).message}` }
  }
  const fields = typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? raw : null
  const lockedKey = fields && Object.keys(locked).find((key) => key in fields)
  if (lockedKey) return { error: `"${lockedKey}" cannot be changed here` }
  const value = fields ? { ...fields, ...locked } : raw
  const result = schema.safeParse(value)
  return result.success ? { value: value as T } : { error: describeIssue(result.error.issues[0]) }
}
