import { z } from 'zod'
import type { CapabilityKey } from '@/contexts/connection'
import { durationText } from '@/utils/duration'
import { formatBytes, formatCount, formatDateTime } from '@/utils/formatters'
import { INT32_MAX, type Int } from '@/utils/numbers'
import { stableJson } from '@/utils/stableJson'
import { countSchema, durationSchema, durationsSchema, labelsSchema, timeSchema } from './configSchemas'

/**
 * One description of the settings of a NATS resource. The form, the JSON view, the read-only view, the comparison before a
 * save and the `nats` command all come from it.
 */

type FieldKind =
  | 'text'
  | 'number'
  | 'bytes'
  | 'duration'
  | 'durations'
  | 'time'
  | 'flag'
  | 'choice'
  | 'subjects'
  | 'texts'
  | 'labels'
  | 'placement'
  | 'source'
  | 'sources'
  | 'republish'
  | 'transform'
  | 'consumer_limits'

interface FieldOption {
  value: string
  label: string
  /** The spelling of the nats CLI where it differs. */
  cli?: string
  /** An existing resource cannot switch to it. */
  onlyAtCreation?: boolean
}

export interface FieldDef<T> {
  label: string
  kind: FieldKind
  section: string
  help?: string
  placeholder?: string
  options?: readonly FieldOption[]
  /** The least number or duration; the fallback passes too. */
  min?: Int
  max?: Int
  /** -1 stands for no limit. */
  unlimited?: boolean
  /** What NATS takes an absent setting for, where the kind does not say it. */
  fallback?: unknown
  requires?: CapabilityKey
  /** Why an existing resource does not take another value. */
  locked?: string | ((stored: T) => string | undefined)
  /** The JSON of a kind that is an object or a list. */
  schema?: z.ZodType
  /**
   * The flag of `nats ... add` without its dashes, or the flags for a value that takes several; null when they cannot say
   * it. A setting without one needs the whole configuration as JSON.
   */
  cli?: string | ((value: never) => string[] | null)
  /** The flag for an absent setting, where the nats CLI has another default than NATS. */
  cliOff?: string
  /** The words NATS uses for the setting when it refuses it. */
  refusal?: RegExp
}

/** One entry per setting of T, so a setting added to the type and not here fails the build. The order is that of the form. */
export type FieldSet<T> = { [Key in keyof Required<T>]: FieldDef<T> }

export type FieldKey<T> = keyof T & string

/** What is wrong with a configuration, at the setting that has to change. */
export interface FieldIssue<T> {
  field: FieldKey<T>
  message: string
  /** Something is still to be typed: said next to the button, not at the field. */
  missing?: boolean
}

export const ONCE_ON = 'Cannot be turned off once it is on.'
export const ONLY_AT_CREATION = 'Cannot be changed after creation.'

export function fieldKeys<T>(fields: FieldSet<T>): FieldKey<T>[] {
  return Object.keys(fields) as FieldKey<T>[]
}

export function fieldLabel<T>(fields: FieldSet<T>, key: string): string {
  return fields[key as FieldKey<T>]?.label ?? key.replace(/_/g, ' ')
}

export function fallbackOf<T>(def: FieldDef<T>): unknown {
  if (def.fallback !== undefined) return def.fallback
  switch (def.kind) {
    case 'text':
    case 'time':
      return ''
    case 'number':
    case 'bytes':
      return def.unlimited ? -1 : 0
    case 'duration':
      return 0
    case 'flag':
      return false
    case 'choice':
      return def.options?.[0]?.value
    case 'subjects':
    case 'texts':
    case 'durations':
    case 'sources':
      return []
    case 'labels':
      return {}
    default:
      return null
  }
}

/** A value in words, exact to the last message, byte and second. */
export function showSetting<T>(def: FieldDef<T>, value: unknown): string {
  const current = value ?? fallbackOf(def)
  if (def.unlimited && Number(current) === -1) return 'Unlimited'
  switch (def.kind) {
    case 'number':
      return formatCount(current as Int)
    case 'bytes':
      return Number(current) < 1024 ? formatBytes(current as Int) : `${formatBytes(current as Int)} (${formatCount(current as Int)} bytes)`
    case 'duration':
      return current === 0 ? 'Unlimited' : durationText(Number(current))
    case 'durations':
      return (current as number[]).map((ns) => durationText(ns)).join(' → ')
    case 'time':
      return formatDateTime(String(current))
    case 'flag':
      return current ? 'On' : 'Off'
    case 'subjects':
    case 'texts':
      return (current as string[]).join(', ')
    case 'labels':
      return Object.entries(current as Record<string, string>).map(([key, label]) => `${key}=${label}`).join(', ')
    case 'choice':
      return def.options?.find((option) => option.value === current)?.label ?? String(current)
    default:
      return String(current)
  }
}

/** Whether a value says more than an absent setting does. */
export function isSet<T>(def: FieldDef<T>, value: unknown): boolean {
  return value !== undefined && value !== null && stableJson(value) !== stableJson(fallbackOf(def))
}

/** A config without the settings at their default. */
export function onlySet<T extends object>(fields: FieldSet<T>, config: T): T {
  return Object.fromEntries(Object.entries(config).filter(([key, value]) => key in fields && isSet(fields[key as FieldKey<T>], value))) as T
}

/** The settings with another value in `next` than in `base`; one that `next` lacks goes back to its default. */
export function settingChanges<T extends object>(fields: FieldSet<T>, base: T, next: T): Partial<Record<FieldKey<T>, unknown>> {
  const changed = fieldKeys(fields).filter((key) => isSet(fields[key], base[key]) || isSet(fields[key], next[key]))
  return Object.fromEntries(
    changed
      .filter((key) => stableJson(base[key] ?? fallbackOf(fields[key])) !== stableJson(next[key] ?? fallbackOf(fields[key])))
      .map((key) => [key, next[key] ?? fallbackOf(fields[key])]),
  ) as Partial<Record<FieldKey<T>, unknown>>
}

export function lockReason<T>(def: FieldDef<T>, stored: T | null): string | undefined {
  if (!stored) return undefined
  return typeof def.locked === 'function' ? def.locked(stored) : def.locked
}

/** The choices for a new resource, or those an existing one can still take. */
export function optionsFor<T>(def: FieldDef<T>, storedValue: unknown, isNew: boolean): readonly FieldOption[] {
  return (def.options ?? []).filter((option) => isNew || !option.onlyAtCreation || option.value === storedValue)
}

/** The changes to a stored resource that NATS does not take; the form cannot make them, but the JSON view can. */
export function forbiddenChanges<T extends object>(fields: FieldSet<T>, stored: T, next: T): FieldIssue<T>[] {
  return (Object.keys(settingChanges(fields, stored, next)) as FieldKey<T>[]).flatMap((field) => {
    const def = fields[field]
    const allowed = optionsFor(def, stored[field] ?? fallbackOf(def), false)
    const isAllowed = !def.options || allowed.some((option) => option.value === (next[field] ?? fallbackOf(def)))
    const message = lockReason(def, stored) ?? (isAllowed ? undefined : ONLY_AT_CREATION)
    return message ? [{ field, message }] : []
  })
}

/** The setting a refusal of NATS is about, judged by its words. */
export function refusedField<T>(fields: FieldSet<T>, message: string): FieldKey<T> | undefined {
  return fieldKeys(fields).find((key) => fields[key].refusal?.test(message))
}

function valueSchema<T>(def: FieldDef<T>): z.ZodType {
  if (def.schema) return def.schema
  switch (def.kind) {
    case 'text':
      return z.string()
    case 'time':
      return timeSchema
    case 'durations':
      return durationsSchema
    case 'number':
    case 'bytes':
      return countSchema({ min: def.min ?? 0, max: def.max ?? INT32_MAX, unlimited: def.unlimited })
    case 'duration':
      return durationSchema(Number(def.min ?? 0))
    case 'flag':
      return z.boolean()
    case 'choice':
      return z.enum((def.options ?? []).map((option) => option.value))
    case 'subjects':
    case 'texts':
      return z.array(z.string())
    case 'labels':
      return labelsSchema
    default:
      throw new Error(`a ${def.kind} needs a schema`)
  }
}

/** The JSON view of the settings: any other field, or a value NATS would replace, is an error that names it. */
export function schemaOf<T>(fields: FieldSet<T>, required: FieldKey<T>): z.ZodType<T> {
  const shape = Object.fromEntries(
    fieldKeys(fields).map((key) => [key, key === required ? valueSchema(fields[key]) : valueSchema(fields[key]).optional()]),
  )
  return z.strictObject(shape) as unknown as z.ZodType<T>
}
