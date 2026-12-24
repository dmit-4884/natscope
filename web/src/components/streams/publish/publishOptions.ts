import type { CapabilityKey } from '@/contexts/connection'
import type { PublishOptions } from '@/stores/drafts/publishDraft'
import type { MessageHeaders } from '@/types/messages'
import { parseTtl } from '@/utils/duration'
import { parseLocalTime, skippedTimeError } from '@/utils/localTime'
import { readWhole } from '@/utils/numbers'
import { goDuration } from '@/utils/duration'

export type ScheduleKind = PublishOptions['schedule']['kind']

export const INCREMENT_HEADER = 'Nats-Incr'


export function isIncrement(options: PublishOptions): boolean {
  return options.increment.trim() !== ''
}

function scheduleHeaders(
  schedule: PublishOptions['schedule'],
  subject: string,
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
    headers['Nats-Schedule'] = cron
    if (schedule.timeZone.trim()) headers['Nats-Schedule-Time-Zone'] = schedule.timeZone.trim()
  }

  const target = schedule.target.trim()
  if (!target) return { headers, error: 'Enter the target subject the schedule publishes to' }
  if (target === subject) {
    return { headers, error: 'The target subject must differ from the subject holding the schedule' }
  }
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
    const schedule = scheduleHeaders(options.schedule, subject)
    if (schedule.error) return { headers, error: schedule.error }
    Object.assign(headers, schedule.headers)
  }

  const typed = new Set(Object.keys(userHeaders).map((key) => key.toLowerCase()))
  const clash = Object.keys(headers).find((key) => typed.has(key.toLowerCase()))
  if (clash) return { headers, error: `${clash} is set both here and in Headers — remove one` }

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
