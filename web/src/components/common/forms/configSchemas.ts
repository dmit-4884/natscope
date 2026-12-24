import { z } from 'zod'
import { DURATION_HINT, durationText, parseDuration } from '@/utils/duration'
import { formatCount } from '@/utils/formatters'
import { INT32_MAX, INT32_MIN, INT64_MAX, INT64_MIN, UINT64_MAX, type Int } from '@/utils/numbers'

const text = z.string().optional()
const flag = z.boolean().optional()

interface Bounds {
  min: Int
  max: Int
  /** -1 stands for no limit. */
  unlimited?: boolean
}

export function countSchema<T extends Int>({ min, max, unlimited = false }: Bounds) {
  const range = `from ${formatCount(min)} to ${formatCount(max)}`
  return z
    .custom<T>(
      (value) => typeof value === 'bigint' || Number.isInteger(value),
      { message: 'must be a whole number', abort: true },
    )
    .refine(
      (value) => (unlimited && Number(value) === -1) || (value >= min && value <= max),
      unlimited ? `must be ${range}, or -1 for no limit` : `must be ${range}`,
    )
}

const whole = <T extends Int>(min: Int, max: Int) => countSchema<T>({ min, max }).optional()

const uint64 = whole<Int>(0, UINT64_MAX)

/** Nanoseconds inside, text like 30s or 7d outside; a plain number is taken as the nanoseconds of the NATS config. */
const durationValue = z.unknown().transform((value, context) => {
  if (typeof value === 'number' || typeof value === 'bigint') return Number(value)
  const parsed = typeof value === 'string' ? parseDuration(value) : { error: DURATION_HINT }
  if (parsed.error === undefined) return parsed.value
  context.addIssue({ code: 'custom', message: `is not a duration. ${parsed.error}` })
  return z.NEVER
})
/** A duration of at least `min` nanoseconds, or 0. */
export function durationSchema(min: number) {
  return durationValue.refine((ns) => ns === 0 || ns >= min, `must be ${durationText(min)} or more, or 0`)
}

export const durationsSchema = z.array(durationValue.refine((ns) => ns > 0, 'must be more than 0'))
export const timeSchema = z.iso.datetime({ offset: true, message: 'must be a time like 2026-12-24T18:30:00Z' })

const duration = durationValue.optional()
const texts = z.array(z.string()).optional()
export const labelsSchema = z.record(z.string(), z.string())

export const placementSchema = z.strictObject({ cluster: text, tags: texts })
export const transformSchema = z.strictObject({ src: z.string(), dest: z.string() })
export const republishSchema = z.strictObject({ src: z.string(), dest: z.string(), headers_only: flag })
export const consumerLimitsSchema = z.strictObject({
  inactive_threshold: duration,
  max_ack_pending: countSchema<number>({ min: 0, max: INT32_MAX }).optional(),
})
export const sourceSchema = z.strictObject({
  name: z.string(),
  opt_start_seq: uint64,
  opt_start_time: text,
  filter_subject: text,
  external: z.strictObject({ api: z.string(), deliver: text }).optional(),
  subject_transforms: z.array(transformSchema).optional(),
})

