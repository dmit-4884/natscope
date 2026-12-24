import { fieldKeys, isSet, type FieldDef } from '@/components/common/forms/fields'
import type { ConsumerInfo, StreamConfig } from '@/types/nats'
import { goDuration } from '@/utils/duration'
import { stringifyJson } from '@/utils/json'
import { shellQuote as sq } from '@/utils/shell'
import { STREAM_FIELDS } from './config/streamFields'
import { cleanStream } from './config/streamRules'
import { CONSUMER_FIELDS } from './consumers/consumerFields'
import { consumerSettings, idleReason, KNOWN_KEYS, storedConsumer } from './consumers/consumerRules'

/** The flags for one setting; null when the CLI has none for its value. */
function flagsFor<T>(def: FieldDef<T>, value: unknown): string[] | null {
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

/** nats 0.4 has --overflow-groups too, but leaves the groups out of the request. */
const PRIORITY_GROUP_FLAG: Record<string, string | undefined> = {
  pinned_client: 'pinned-groups',
  prioritized: 'prioritized-groups',
}

/** A `nats consumer add` command that creates the same consumer without a question; like the one of a stream. */
export function consumerConfigToNatsCli(consumer: ConsumerInfo, streamName: string): string {
  const settings = storedConsumer(consumerSettings(consumer))
  const raw = (consumer.raw?.config ?? {}) as Record<string, unknown>
  const unknown = Object.keys(raw).filter((key) => !KNOWN_KEYS.has(key))
  const flags = fieldKeys(CONSUMER_FIELDS)
    .filter((key) => key !== 'name' && key !== 'priority_groups' && (key === 'ack_wait' || !idleReason(settings, key)))
    .map((key) => flagsFor(CONSUMER_FIELDS[key], settings[key]))
  if (settings.priority_policy) {
    const groupFlag = PRIORITY_GROUP_FLAG[settings.priority_policy]
    flags.push(groupFlag ? (settings.priority_groups ?? []).map((group) => `--${groupFlag}=${sq(group)}`) : null)
  }

  const notes = [
    ...(consumer.paused ? [`# NOTE: the consumer is paused${consumer.pause_until ? ` until ${consumer.pause_until}` : ''}; the copy is not`] : []),
    ...(unknown.length > 0 ? [`# NOTE: Natscope does not know ${unknown.join(', ')}; check that your nats CLI sets it`] : []),
  ]
  // After -- a name that starts with a dash is no flag.
  const target = `${sq(streamName)} ${sq(consumer.name)}`
  const isDashed = streamName.startsWith('-') || consumer.name.startsWith('-')
  if (unknown.length === 0 && !flags.includes(null)) {
    const options = `${flags.flat().join(' ')} --defaults`
    return [`nats consumer add ${isDashed ? `${options} -- ${target}` : `${target} ${options}`}`, ...notes].join('\n')
  }
  const { pause_until: _paused, ...config } = raw
  const json = stringifyJson({ ...config, metadata: settings.metadata ?? {} }, 2)
  return [`nats consumer add --config /dev/stdin ${isDashed ? '-- ' : ''}${target} <<'JSON'\n${json}\nJSON`, ...notes].join('\n')
}
