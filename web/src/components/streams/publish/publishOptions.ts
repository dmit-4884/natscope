import type { CapabilityKey } from '@/contexts/connection'
import type { PublishOptions } from '@/stores/drafts/publishDraft'
import type { MessageHeaders } from '@/types/messages'
import { goDuration, parseTtl } from '@/utils/duration'
import { parseLocalTime, skippedTimeError } from '@/utils/localTime'
import { readWhole } from '@/utils/numbers'
import { streamSubjectError } from './subjectPatternUtils'

export type ScheduleKind = PublishOptions['schedule']['kind']

export const INCREMENT_HEADER = 'Nats-Incr'

const CRON_MACROS = ['@yearly', '@annually', '@monthly', '@weekly', '@daily', '@midnight', '@hourly']

interface CronField {
  name: string
  min: number
  max: number
  /** Stand for the numbers from `min` on. */
  words?: string[]
}

const CRON_FIELDS: CronField[] = [
  { name: 'second', min: 0, max: 59 },
  { name: 'minute', min: 0, max: 59 },
  { name: 'hour', min: 0, max: 23 },
  { name: 'day of the month', min: 1, max: 31 },
  { name: 'month', min: 1, max: 12, words: ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'] },
  { name: 'day of the week', min: 0, max: 6, words: ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] },
]

/** The numbers a field stands for: a list of them, of ranges like 2-5 and of steps like 0-30/5. Null when NATS cannot read it. */
function readCronField(text: string, { min, max, words = [] }: CronField): Set<number> | null {
  const numberOf = (part: string) => {
    const word = words.indexOf(part.toLowerCase())
    return word >= 0 ? min + word : /^\+?\d+$/.test(part) ? Number(part) : NaN
  }
  const numbers = new Set<number>()
  // NATS passes over the empty items of a list, and over what follows the star of a range.
  for (const item of text.split(',').filter(Boolean)) {
    const [range, stepText, ...tooMany] = item.split('/')
    const step = stepText === undefined ? 1 : /^\+?\d+$/.test(stepText) ? Number(stepText) : 0
    const ends = range.split('-')
    const isAny = ends[0] === '*' || ends[0] === '?'
    const [from, to = stepText === undefined ? from : max, ...more] = isAny ? [min, max] : ends.map(numberOf)
    if (tooMany.length > 0 || more.length > 0 || step === 0 || !(from >= min && to <= max && from <= to)) return null
    for (let n = from; n <= to; n += step) numbers.add(n)
  }
  return numbers.size > 0 ? numbers : null
}

const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]

/** Why NATS cannot read the expression, or undefined. */
export function cronError(text: string): string | undefined {
  const cron = text.trim()
  if (!cron || CRON_MACROS.includes(cron)) return undefined
  const fields = cron.split(/\s+/)
  if (cron.startsWith('@')) return `Enter six fields or one of ${CRON_MACROS.join(', ')}`
  if (fields.length !== 6) return `Enter six fields, from seconds to the day of the week; there ${fields.length === 1 ? 'is' : 'are'} ${fields.length}`
  const read = CRON_FIELDS.map((field, i) => readCronField(fields[i], field))
  const wrong = read.indexOf(null)
  if (wrong < 0) {
    const [, , , days, months] = read as Set<number>[]
    // With a weekday of its own a schedule runs on that day or on the date.
    const isAnyWeekday = fields[5].split(',').some((item) => /^[*?][^/]*(\/\+?0*1)?$/.test(item))
    const hasDate = [...months].some((month) => [...days].some((day) => day <= DAYS_IN_MONTH[month - 1]))
    return hasDate || !isAnyWeekday ? undefined : `No month of "${fields[4]}" has a day ${fields[3]}`
  }
  const { name, min, max, words } = CRON_FIELDS[wrong]
  const orWords = words ? ` or ${words[0].toUpperCase()} to ${words[words.length - 1].toUpperCase()}` : ''
  return `The ${name} "${fields[wrong]}" is not right: enter ${min} to ${max}${orWords}, * for any, a range like 2-5 or a step like */2`
}

export function timeZoneError(text: string): string | undefined {
  const timeZone = text.trim()
  if (!timeZone) return undefined
  try {
    new Intl.DateTimeFormat('en', { timeZone })
    return /^[+-]/.test(timeZone) ? 'Enter the name of a time zone, like Europe/Amsterdam' : undefined
  } catch {
    return `There is no time zone "${timeZone}". Enter a name like Europe/Amsterdam`
  }
}

/** Whether the schedule publishes again and again, for as long as its message is in the stream. */
export const isRepeating = ({ schedule }: PublishOptions): boolean => schedule.enabled && schedule.kind !== 'at'

export function isIncrement(options: PublishOptions): boolean {
  return options.increment.trim() !== ''
}

function scheduleHeaders(
  schedule: PublishOptions['schedule'],
  subject: string,
  streamSubjects: string[] | undefined,
): { headers: Record<string, string>; error?: string } {
  const headers: Record<string, string> = {}
  if (schedule.kind === 'at') {
    const at = parseLocalTime(schedule.at)
    if (at === null) return { headers, error: 'Pick when the scheduled message is published' }
    const skipped = skippedTimeError(schedule.at)
    if (skipped) return { headers, error: skipped }
    if (at <= Date.now()) return { headers, error: 'The schedule time must be in the future' }
    headers['Nats-Schedule'] = `@at ${new Date(at).toISOString().replace(/\.\d{3}Z$/, 'Z')}`
  } else if (schedule.kind === 'every') {
    const every = parseTtl(schedule.every)
    if (every.error !== undefined) return { headers, error: `Interval: ${every.error}` }
    if (every.value === undefined) return { headers, error: 'Enter the interval, like 30s, 5m or 1h' }
    headers['Nats-Schedule'] = `@every ${goDuration(every.value)}`
  } else {
    const cron = schedule.cron.trim()
    if (!cron) return { headers, error: 'Enter a cron expression' }
    const wrong = cronError(cron) ?? timeZoneError(schedule.timeZone)
    if (wrong) return { headers, error: wrong }
    headers['Nats-Schedule'] = cron
    if (schedule.timeZone.trim()) headers['Nats-Schedule-Time-Zone'] = schedule.timeZone.trim()
  }

  const target = schedule.target.trim()
  if (!target) return { headers, error: 'Enter the target subject the schedule publishes to' }
  if (target === subject) {
    return { headers, error: 'The target subject must differ from the subject holding the schedule' }
  }
  const targetError = streamSubjectError(target, streamSubjects)
  if (targetError) return { headers, error: `Target subject: ${targetError}` }
  headers['Nats-Schedule-Target'] = target

  const ttl = parseTtl(schedule.ttl)
  if (ttl.error !== undefined) return { headers, error: `Scheduled message TTL: ${ttl.error}` }
  if (ttl.value !== undefined) headers['Nats-Schedule-TTL'] = goDuration(ttl.value)
  return { headers }
}

export function buildOptionHeaders(
  options: PublishOptions,
  subject: string,
  userHeaders: MessageHeaders,
  streamSubjects?: string[],
): { headers: Record<string, string>; error?: string } {
  const headers: Record<string, string> = {}

  const ttl = parseTtl(options.ttl)
  if (ttl.error !== undefined) return { headers, error: `Message TTL: ${ttl.error}` }
  if (ttl.value !== undefined) headers['Nats-TTL'] = goDuration(ttl.value)

  if (isIncrement(options)) {
    const increment = readWhole(options.increment.trim())
    if (increment === null) return { headers, error: 'Increment must be a whole number, e.g. 1 or -5' }
    headers[INCREMENT_HEADER] = increment < 0 ? String(increment) : `+${increment}`
  }

  if (options.schedule.enabled) {
    const schedule = scheduleHeaders(options.schedule, subject, streamSubjects)
    if (schedule.error) return { headers, error: schedule.error }
    Object.assign(headers, schedule.headers)
  }

  const clash = Object.keys(headers).find((key) => key in userHeaders)
  if (clash) return { headers, error: `${clash} is set both here and in Headers: remove one` }

  return { headers }
}

export interface StreamPublishFeatures {
  msgTtl: boolean
  msgSchedules: boolean
  msgCounter: boolean
}

export interface OptionAvailability {
  ttlUnavailable?: string
  incrementUnavailable?: string
  scheduleUnavailable?: string
  cronUnavailable?: string
}

export function optionAvailability(
  unsupportedReason: (feature: CapabilityKey) => string | undefined,
  stream: StreamPublishFeatures | undefined,
): OptionAvailability {
  const out: OptionAvailability = {}
  const streamTtlReason = stream?.msgCounter
    ? 'Counter streams take no per-message TTL'
    : 'Enable "Allow Per-Message TTL" on this stream first'
  const streamScheduleReason = stream?.msgCounter
    ? 'Counter streams take no schedules'
    : 'Enable "Allow Message Schedules" on this stream first'
  const ttl = unsupportedReason('messageTtl') ?? (stream && !stream.msgTtl ? streamTtlReason : undefined)
  const increment =
    unsupportedReason('msgCounters') ?? (stream && !stream.msgCounter ? 'Only counter streams accept increments' : undefined)
  const schedule =
    unsupportedReason('msgSchedules') ?? (stream && !stream.msgSchedules ? streamScheduleReason : undefined)
  const cron = unsupportedReason('cronSchedules')
  if (ttl) out.ttlUnavailable = ttl
  if (increment) out.incrementUnavailable = increment
  if (schedule) out.scheduleUnavailable = schedule
  if (cron) out.cronUnavailable = cron
  return out
}
