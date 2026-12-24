import { forbiddenChanges, onlySet, settingChanges, type FieldIssue, type FieldKey } from '@/components/common/forms/fields'
import { subjectsOverlap } from '@/shared/domain/subjectMatch'
import type { StreamConfig, StreamConfigPatch, StreamPlacement } from '@/types/nats'
import { isMirrorConfigured, namedSources, normalizeSubjects, subjectRowError, validateStreamName } from './streamConfigUtils'
import { STREAM_FIELDS } from './streamFields'

export type StreamIssue = FieldIssue<StreamConfig>

const DEFAULT_DUPLICATE_WINDOW = 120_000_000_000
const MAX_NAME_LENGTH = 255
/** NATS keeps these keys itself and replaces what a client sends. */
const SERVER_METADATA = '_nats.'

function cleanPlacement({ cluster, tags }: StreamPlacement): StreamPlacement | undefined {
  const named = (tags ?? []).map((tag) => tag.trim()).filter(Boolean)
  const name = cluster?.trim() || undefined
  return name || named.length > 0 ? { cluster: name, tags: named.length > 0 ? named : undefined } : undefined
}

/** A configuration as the user edits it: the metadata NATS writes itself is not theirs to change. */
export function withoutServerMetadata(config: StreamConfig): StreamConfig {
  const own = Object.entries(config.metadata ?? {}).filter(([key]) => !key.startsWith(SERVER_METADATA))
  return { ...config, metadata: own.length > 0 ? Object.fromEntries(own) : undefined }
}

/** The configuration to send: without blank rows, half-named sources and settings at their default. */
export function cleanStream(config: StreamConfig): StreamConfig {
  const mirror = isMirrorConfigured(config) ? config.mirror : undefined
  return onlySet(STREAM_FIELDS, {
    ...withoutServerMetadata(config),
    name: config.name.trim(),
    description: config.description?.trim(),
    // The form keeps the subjects while a mirror is filled in, in case the user changes their mind.
    subjects: mirror ? undefined : normalizeSubjects(config.subjects),
    mirror,
    sources: namedSources(config.sources),
    placement: config.placement && cleanPlacement(config.placement),
  })
}

/** What NATS stores for a configuration: it fills in and turns on some settings by itself. */
export function asStored(config: StreamConfig): StreamConfig {
  const stored = cleanStream(config)
  if (stored.subject_delete_marker_ttl) stored.allow_msg_ttl = true
  if (stored.subject_delete_marker_ttl || stored.allow_msg_schedules) stored.allow_rollup_hdrs = true
  if (!stored.duplicate_window && !stored.mirror && !stored.sources) {
    stored.duplicate_window = Math.min(DEFAULT_DUPLICATE_WINDOW, stored.max_age || DEFAULT_DUPLICATE_WINDOW)
  }
  return stored
}

/** The change to send. The server leaves an absent setting alone, so what somebody else changed meanwhile stays. */
export function streamPatch(base: StreamConfig, next: StreamConfig): StreamConfigPatch {
  return settingChanges(STREAM_FIELDS, asStored(base), asStored(next)) as StreamConfigPatch
}

/** The configuration once `patch` is applied. */
export function applyStreamPatch(current: StreamConfig, patch: StreamConfigPatch): StreamConfig {
  return onlySet(STREAM_FIELDS, { ...asStored(current), ...patch } as StreamConfig)
}

/** What NATS would refuse or silently replace, in the order of the form. `stored` is the stream that is edited. */
export function streamIssues(config: StreamConfig, stored: StreamConfig | null): StreamIssue[] {
  const c = cleanStream(config)
  const before = stored && cleanStream(stored)
  const issues: StreamIssue[] = []
  const add = (field: FieldKey<StreamConfig>, message: string, missing = false) => issues.push({ field, message, missing })

  if (before) issues.push(...forbiddenChanges(STREAM_FIELDS, before, c))
  if (!c.name) add('name', 'Enter a stream name.', true)
  else if (validateStreamName(c.name)) add('name', validateStreamName(c.name)!)
  else if (new TextEncoder().encode(c.name).length > MAX_NAME_LENGTH) add('name', `Enter ${MAX_NAME_LENGTH} bytes or less.`)

  if (c.sealed && !before) add('sealed', 'A new stream cannot be sealed. Create it, then seal it.')

  if (c.mirror_direct && !c.mirror && !before) add('mirror_direct', 'Needs a mirror.')

  const subjects = c.subjects ?? []
  if (subjects.length === 0 && !c.mirror && !c.sources) add('subjects', 'Add at least one subject, a source or a mirror.', true)
  for (const [index, subject] of subjects.entries()) {
    const wrong = before?.subjects?.includes(subject) ? undefined : subjectRowError(subject)
    const other = subjects.slice(index + 1).find((next) => subjectsOverlap(subject, next))
    if (wrong) add('subjects', `Subject "${subject}": ${wrong}`)
    else if (other !== undefined) add('subjects', other === subject ? `"${subject}" is there twice.` : `"${subject}" and "${other}" overlap.`)
  }
  if (subjects.includes('>') && !c.no_ack) add('subjects', 'Capturing every subject (>) needs No Ack.')

  if (c.duplicate_window && c.max_age && c.duplicate_window > c.max_age) add('duplicate_window', 'Cannot be longer than Max Age.')
  if (c.discard_new_per_subject && c.discard !== 'new') add('discard_new_per_subject', 'Needs Discard Policy New.')
  if (c.discard_new_per_subject && !c.max_msgs_per_subject) add('discard_new_per_subject', 'Needs Max Messages Per Subject.')
  if (c.deny_purge && (c.allow_rollup_hdrs || c.subject_delete_marker_ttl || c.allow_msg_schedules)) {
    add('deny_purge', 'Does not go along with rollups, which Allow Rollup, Delete Marker TTL and Message Schedules use.')
  }

  if (c.allow_msg_counter) {
    if (c.discard === 'new') add('allow_msg_counter', 'Needs Discard Policy Old.')
    if (c.retention) add('allow_msg_counter', 'Needs Limits retention.')
    if (c.allow_msg_ttl || c.subject_delete_marker_ttl) add('allow_msg_counter', 'Does not go along with per-message TTL.')
    if (c.allow_msg_schedules) add('allow_msg_counter', 'Does not go along with message schedules.')
  }
  if (c.allow_msg_schedules) {
    if (c.discard === 'new') add('allow_msg_schedules', 'Needs Discard Policy Old.')
    if (c.sources || c.mirror) add('allow_msg_schedules', 'Does not go along with sources or a mirror.')
  }
  if (c.persist_mode) {
    if (c.storage) add('persist_mode', 'Async needs File storage.')
    if (c.num_replicas) add('persist_mode', 'Async needs one replica.')
    if (c.allow_atomic) add('persist_mode', 'Async does not go along with atomic publish.')
  }

  if (c.mirror) {
    const conflicts = (['sources', 'first_seq', 'allow_msg_counter', 'allow_atomic', 'allow_batched', 'subject_delete_marker_ttl'] as const).filter((key) => c[key])
    for (const key of conflicts) add(key, 'Does not go along with a mirror.')
  }
  for (const source of [c.mirror, ...(c.sources ?? [])]) {
    if (source?.filter_subject && source.subject_transforms?.length) {
      add(source === c.mirror ? 'mirror' : 'sources', `${source.name}: use a filter subject or subject transforms, not both.`)
    }
  }

  for (const key of ['republish', 'subject_transform'] as const) {
    const pair = c[key]
    if (pair && (!pair.src.trim() || !pair.dest.trim())) add(key, `Enter the ${pair.src.trim() ? 'destination' : 'source'} too: one side alone does nothing.`)
  }
  if (c.republish?.dest && subjects.some((subject) => subjectsOverlap(subject, c.republish!.dest))) {
    add('republish', 'The destination is a subject of this stream, so messages would go round in circles.')
  }
  return issues
}
