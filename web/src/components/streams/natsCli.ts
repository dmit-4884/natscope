import { fieldKeys, isSet, type FieldDef } from '@/components/common/forms/fields'
import type { StreamConfig, ConsumerConfig } from '@/types/nats'
import { goDuration } from '@/utils/duration'
import { stringifyJson } from '@/utils/json'
import { shellQuote as sq } from '@/utils/shell'
import { STREAM_FIELDS } from './config/streamFields'
import { cleanStream } from './config/streamRules'

/**
 * Generate official `nats` CLI commands from a stream/consumer config (flags of
 * natscli v0.4). Config durations are NANOSECONDS, rendered as Go durations.
 * Every non-default config field that has no flag is listed in a `# NOTE` line,
 * found by scanning the whole config object, so a new field is never dropped
 * silently.
 */

function isDefaultValue(value: unknown): boolean {
  if (value === undefined || value === null || value === false || value === 0 || value === '') return true
  if (Array.isArray(value)) return value.length === 0
  if (typeof value === 'object') return Object.values(value).every(isDefaultValue)
  return false
}

function unhandledKeys(config: object, handled: ReadonlySet<string>): string[] {
  return Object.entries(config)
    .filter(([key, value]) => !handled.has(key) && !isDefaultValue(value))
    .map(([key]) => key)
}

function omissionNote(keys: string[]): string {
  return keys.length > 0 ? `\n# NOTE: omitted (no CLI flag; set via the JSON config): ${keys.join(', ')}` : ''
}

/** The flags for one setting; null when the CLI has none for its value. */
function flagsFor(def: FieldDef<StreamConfig>, value: unknown): string[] | null {
  if (!isSet(def, value)) return def.cliOff ? [`--${def.cliOff}`] : []
  if (typeof def.cli === 'function') return def.cli(value as never)
  if (!def.cli) return null
  switch (def.kind) {
    case 'flag':
      return [`--${def.cli}`]
    case 'duration':
      return [`--${def.cli}=${goDuration(value as number)}`]
    case 'choice':
      return [`--${def.cli}=${def.options?.find((option) => option.value === value)?.cli ?? String(value)}`]
    case 'text':
      return [`--${def.cli}=${sq(String(value))}`]
    default:
      return [`--${def.cli}=${String(value)}`]
  }
}

/**
 * A `nats stream add` command that creates the same stream without a question. A setting that has no flag, such as the
 * filter of a source, sends the whole configuration as JSON instead. `raw` is the configuration as the server sent it.
 */
export function streamConfigToNatsCli(config: StreamConfig, raw: Record<string, unknown> = {}): string {
  const { name, sealed, ...settings } = cleanStream(config)
  const unknown = Object.keys(raw).filter((key) => !(key in STREAM_FIELDS))
  const flags = fieldKeys(STREAM_FIELDS)
    .filter((key) => key !== 'name' && key !== 'sealed')
    .map((key) => flagsFor(STREAM_FIELDS[key], settings[key as keyof typeof settings]))

  const notes = [
    ...(sealed ? [`# NOTE: the stream is sealed; once the copy is filled, run: nats stream seal ${sq(name)}`] : []),
    ...(unknown.length > 0 ? [`# NOTE: Natscope does not know ${unknown.join(', ')}; check that your nats CLI sets it`] : []),
  ]
  // A name that starts with a dash would be read as a flag.
  const target = name.startsWith('-') ? `-- ${sq(name)}` : sq(name)
  const known = flags.filter((flag) => flag !== null).flat()
  if (unknown.length === 0 && known.length > 0 && !flags.includes(null)) {
    const command = name.startsWith('-')
      ? `nats stream add ${known.join(' ')} --defaults ${target}`
      : `nats stream add ${target} ${known.join(' ')} --defaults`
    return [command, ...notes].join('\n')
  }
  // The CLI checks the JSON against a schema that wants the settings at their default too, so it gets the server's own.
  const json = stringifyJson({ ...raw, ...settings, name, metadata: settings.metadata ?? {}, sealed: false }, 2)
  return [`nats stream add --config /dev/stdin ${target} <<'JSON'\n${json}\nJSON`, ...notes].join('\n')
}

// Map deliver_policy to the CLI's --deliver value; by_start_time isn't
// expressible as a flag, so it falls back to "all" (caller emits a NOTE).
function cliDeliver(c: ConsumerConfig): string {
  switch (c.deliver_policy) {
    case 'new':
      return 'new'
    case 'last':
      return 'last'
    case 'last_per_subject':
      return 'subject'
    case 'by_start_sequence':
      return String(c.opt_start_seq ?? 1)
    case 'by_start_time':
    case 'all':
    default:
      return 'all'
  }
}

const CONSUMER_HANDLED: ReadonlySet<string> = new Set([
  'name',
  'durable_name',
  'description',
  'deliver_subject',
  'deliver_group',
  'deliver_policy',
  'opt_start_seq',
  'opt_start_time',
  'ack_policy',
  'ack_wait',
  'max_deliver',
  'backoff',
  'filter_subject',
  'filter_subjects',
  'replay_policy',
  'rate_limit_bps',
  'sample_freq',
  'max_waiting',
  'max_ack_pending',
  'flow_control',
  'idle_heartbeat',
  'headers_only',
  'max_batch',
  'max_expires',
  'max_bytes',
  'inactive_threshold',
  'num_replicas',
  'mem_storage',
  'metadata',
  'priority_policy',
  'priority_groups',
  'priority_timeout',
])

const PRIORITY_GROUP_FLAG: Record<string, string> = {
  pinned_client: '--pinned-groups',
  overflow: '--overflow-groups',
  prioritized: '--prioritized-groups',
}

/**
 * Build a `nats consumer add` command; consumerName is the durable name (passed
 * explicitly so callers can label ephemerals). A consumer with a deliver subject
 * stays a push consumer (`--target`); every other one is pull.
 */
export function consumerConfigToNatsCli(consumerName: string, streamName: string, c: ConsumerConfig, pauseUntil?: string): string {
  const flags: string[] = []

  const filters = c.filter_subjects && c.filter_subjects.length > 0
    ? c.filter_subjects
    : c.filter_subject
      ? [c.filter_subject]
      : []
  for (const f of filters) flags.push(`--filter=${sq(f)}`)

  flags.push(`--deliver=${cliDeliver(c)}`)
  if (c.ack_policy) flags.push(`--ack=${c.ack_policy}`)
  if (c.ack_wait && c.ack_wait > 0) flags.push(`--wait=${goDuration(c.ack_wait)}`)
  flags.push(`--max-deliver=${c.max_deliver ?? -1}`)
  if (c.replay_policy) flags.push(`--replay=${c.replay_policy}`)
  if (c.max_ack_pending != null) flags.push(`--max-pending=${c.max_ack_pending}`)
  if (c.max_waiting != null && c.max_waiting > 0) flags.push(`--max-waiting=${c.max_waiting}`)
  if (c.num_replicas != null && c.num_replicas > 0) flags.push(`--replicas=${c.num_replicas}`)
  // natscli expects an integer percentage, not a "%" suffix.
  if (c.sample_freq) flags.push(`--sample=${String(c.sample_freq).replace('%', '')}`)
  if (c.description) flags.push(`--description=${sq(c.description)}`)
  if (c.rate_limit_bps) flags.push(`--bps=${c.rate_limit_bps}`)
  if (c.headers_only) flags.push('--headers-only')
  if (c.mem_storage) flags.push('--memory')
  if (c.inactive_threshold && c.inactive_threshold > 0) flags.push(`--inactive-threshold=${goDuration(c.inactive_threshold)}`)
  for (const [key, value] of Object.entries(c.metadata ?? {})) flags.push(`--metadata=${sq(`${key}=${value}`)}`)

  const omitted = unhandledKeys(c, CONSUMER_HANDLED)

  if (c.deliver_subject) {
    flags.push(`--target=${sq(c.deliver_subject)}`)
    if (c.deliver_group) flags.push(`--deliver-group=${sq(c.deliver_group)}`)
    if (c.flow_control) flags.push('--flow-control')
    if (c.idle_heartbeat && c.idle_heartbeat > 0) flags.push(`--heartbeat=${goDuration(c.idle_heartbeat)}`)
    flags.push('--defaults')
  } else {
    if (c.max_batch) flags.push(`--max-pull-batch=${c.max_batch}`)
    if (c.max_expires && c.max_expires > 0) flags.push(`--max-pull-expire=${goDuration(c.max_expires)}`)
    if (c.max_bytes) flags.push(`--max-pull-bytes=${c.max_bytes}`)
    const groupFlag = PRIORITY_GROUP_FLAG[c.priority_policy ?? '']
    if (groupFlag && c.priority_groups) for (const group of c.priority_groups) flags.push(`${groupFlag}=${sq(group)}`)
    else if (c.priority_groups && c.priority_groups.length > 0) omitted.push('priority_groups')
    if (c.priority_timeout && c.priority_timeout > 0) flags.push(`--pinned-ttl=${goDuration(c.priority_timeout)}`)
    // Without --pull natscli prompts interactively, breaking reproducibility.
    flags.push('--pull')
  }

  if (c.backoff && c.backoff.length > 0) omitted.push('backoff')
  if (pauseUntil) omitted.push(`pause_until (${pauseUntil}; use --pause=<duration or timestamp>)`)

  let cmd = `nats consumer add ${sq(streamName)} ${sq(consumerName)} ${flags.join(' ')}${omissionNote(omitted)}`

  // by_start_time isn't expressible as --deliver (see cliDeliver) — falls back
  // to "all", so NOTE the user.
  if (c.deliver_policy === 'by_start_time') {
    cmd += `\n# NOTE: deliver_policy by_start_time is not reproducible as a flag; ` +
      `set the start time manually${c.opt_start_time ? ` (was ${c.opt_start_time})` : ''}.`
  }

  return cmd
}
