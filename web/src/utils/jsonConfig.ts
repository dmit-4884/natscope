import { z } from 'zod'
import { durationText } from './duration'
import { parseIntJson, stringifyJson } from './json'
import { stableJson } from './stableJson'

export type ParsedJson<T> = { value: T; error?: undefined } | { value?: undefined; error: string }

/** The settings that hold nanoseconds; the text shows and reads them as durations like 7d or 1h30m. */
const DURATION_FIELDS = new Set([
  'max_age',
  'duplicate_window',
  'subject_delete_marker_ttl',
  'ack_wait',
  'backoff',
  'max_expires',
  'inactive_threshold',
  'idle_heartbeat',
  'priority_timeout',
  'ttl',
  'limit_marker_ttl',
])

/** A config with its durations as text. */
export function readableConfig(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(readableConfig)
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(
    Object.entries(value).map(([key, field]: [string, unknown]) => [
      key,
      DURATION_FIELDS.has(key) ? readableDuration(field) : readableConfig(field),
    ]),
  )
}

function readableDuration(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(readableDuration)
  return typeof value === 'number' ? durationText(value) : value
}

export function configToJson(value: unknown): string {
  return stringifyJson(readableConfig(value), 2)
}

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

function asObject(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null
}

/**
 * Lets a schema take the info of a stream or consumer too, as `nats stream info --json` prints it, for the `config` in it.
 * `read` turns the names NATS uses into those of the schema.
 */
export function acceptingInfo<T>(
  schema: z.ZodType<T>,
  read: (config: Record<string, unknown>, isInfo: boolean, context: z.RefinementCtx) => unknown = (config) => config,
): z.ZodType<T> {
  return z.preprocess((value, context) => {
    const fields = asObject(value)
    const config = asObject(fields?.config)
    return fields ? read(config ?? fields, config !== null, context) : value
  }, schema)
}

/**
 * Reads a config typed as JSON. A field or a value the schema does not know is an error that names it, and so is a field
 * of `locked`, which holds the values the text cannot change.
 */
export function parseJsonConfig<T>(text: string, schema: z.ZodType<T>, locked: Record<string, unknown> = {}): ParsedJson<T> {
  let raw: unknown
  try {
    raw = parseIntJson(text)
  } catch (error) {
    return { error: `JSON Error: ${(error as Error).message}` }
  }
  const whole = asObject(raw)
  const config = asObject(whole?.config)
  const fields = config ?? whole
  const lockedKey = fields && Object.keys(locked).find((key) => key in fields && stableJson(fields[key]) !== stableJson(locked[key]))
  if (lockedKey) return { error: `"${lockedKey}" cannot be changed here` }
  const value = fields ? { ...fields, ...locked } : raw
  const result = schema.safeParse(config ? { config: value } : value)
  return result.success ? { value: result.data } : { error: describeIssue(result.error.issues[0]) }
}
