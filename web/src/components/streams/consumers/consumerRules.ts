import { fieldKeys, forbiddenChanges, isSet, onlySet, settingChanges, type FieldIssue, type FieldKey } from '@/components/common/forms/fields'
import { subjectsOverlap } from '@/shared/domain/subjectMatch'
import type { ConsumerCreateRequest, ConsumerUpdateRequest } from '@/types/management'
import type { ConsumerInfo, StreamInfo } from '@/types/nats'
import { formatCount } from '@/utils/formatters'
import { plural } from '@/utils/plural'
import { normalizeSubjects, ownMetadata, subjectRowError } from '../config/streamConfigUtils'
import { CONSUMER_FIELDS } from './consumerFields'
import { getFilterSubjectsArray, isOutOfReach } from './consumerUtils'

type Settings = ConsumerCreateRequest

export type ConsumerConfigIssue = FieldIssue<Settings>

export const NEW_CONSUMER: Settings = { name: '' }

const NAME_FORBIDDEN = /[\s.*>/\\]/
const PRIORITY_GROUP = /^[a-zA-Z0-9/_=-]{1,16}$/

export function consumerSettings({ name, config = {} }: ConsumerInfo): Settings {
  const { durable_name: durable, filter_subject: _one, filter_subjects: _many, ...rest } = config
  return withoutIdle({
    ...(rest as Omit<Settings, 'name'>),
    name,
    ephemeral: !durable,
    filter_subjects: getFilterSubjectsArray({ config }),
    metadata: ownMetadata(config.metadata),
  })
}

const hasBackoff = (config: Settings) => (config.backoff?.length ?? 0) > 0

/** Why a setting has no meaning next to the others, so that nobody sends it; undefined when it has one. */
export function idleReason(config: Settings, key: FieldKey<Settings>): string | undefined {
  const isPush = !!config.deliver_subject?.trim()
  const policy = config.priority_policy ?? 'none'
  const pullOnly = isPush ? 'Applies to pull consumers only, and a Deliver Subject makes a push consumer.' : undefined
  switch (key) {
    case 'ack_wait':
      return hasBackoff(config) ? 'Backoff takes its place: NATS uses the first interval.' : undefined
    case 'opt_start_seq':
      return config.deliver_policy === 'by_start_sequence' ? undefined : 'Needs the Deliver Policy By Start Sequence.'
    case 'opt_start_time':
      return config.deliver_policy === 'by_start_time' ? undefined : 'Needs the Deliver Policy By Start Time.'
    case 'deliver_group':
    case 'idle_heartbeat':
    case 'flow_control':
    case 'rate_limit_bps':
      return isPush ? undefined : 'Applies to push consumers only, which have a Deliver Subject.'
    case 'max_waiting':
    case 'max_batch':
    case 'max_bytes':
    case 'max_expires':
    case 'priority_policy':
      return pullOnly
    case 'priority_groups':
      return pullOnly ?? (policy === 'none' ? 'Needs a Priority Policy.' : undefined)
    case 'priority_timeout':
      return pullOnly ?? (policy === 'pinned_client' ? undefined : 'Needs the Priority Policy Pinned client.')
    default:
      return undefined
  }
}

/** The settings without those that mean nothing next to the others. */
export function withoutIdle(config: Settings): Settings {
  return Object.fromEntries(Object.entries(config).filter(([key]) => !idleReason(config, key as FieldKey<Settings>))) as unknown as Settings
}

/** The settings to send: without blank rows and those that mean nothing next to the others. */
export function cleanConsumer(config: Settings): Settings {
  const trimmed: Settings = {
    ...config,
    name: config.name.trim(),
    description: config.description?.trim(),
    filter_subjects: normalizeSubjects(config.filter_subjects),
    deliver_subject: config.deliver_subject?.trim(),
    deliver_group: config.deliver_group?.trim(),
    sample_freq: config.sample_freq?.trim(),
    priority_groups: normalizeSubjects(config.priority_groups),
    ack_wait: config.ack_wait || undefined,
    priority_timeout: config.priority_timeout || undefined,
  }
  return Object.fromEntries(Object.entries(withoutIdle(trimmed)).filter(([, value]) => value !== undefined)) as unknown as Settings
}

/** What NATS stores for the settings, without those at their default. */
export function storedConsumer(config: Settings): Settings {
  const clean = cleanConsumer(config)
  return onlySet(CONSUMER_FIELDS, { ...clean, ...(hasBackoff(clean) ? { ack_wait: clean.backoff![0] } : {}) })
}

/** The change to send. The server leaves an absent setting alone, so what somebody else changed meanwhile stays. */
export function consumerPatch(base: Settings, next: Settings): ConsumerUpdateRequest {
  const patch = settingChanges(CONSUMER_FIELDS, storedConsumer(base), storedConsumer(next)) as ConsumerUpdateRequest
  if (hasBackoff(next)) delete patch.ack_wait
  return patch
}

/** The settings once `patch` is applied. */
export function applyConsumerPatch(current: Settings, patch: ConsumerUpdateRequest): Settings {
  return storedConsumer({ ...storedConsumer(current), ...patch })
}

interface IssueContext {
  /** The settings of the consumer that is edited; null for a new one. */
  stored: Settings | null
  /** The names of the consumers the stream has. */
  taken?: readonly string[]
  /** Why the server takes no prioritized policy. */
  prioritizedUnsupported?: string
}

/** What NATS would refuse or silently replace, in the order of the form. */
export function consumerIssuesOf(config: Settings, { stored, taken = [], prioritizedUnsupported }: IssueContext): ConsumerConfigIssue[] {
  const c = cleanConsumer(config)
  const issues: ConsumerConfigIssue[] = []
  const add = (field: FieldKey<Settings>, message: string, missing = false) => issues.push({ field, message, missing })

  for (const key of fieldKeys(CONSUMER_FIELDS)) {
    const reason = isSet(CONSUMER_FIELDS[key], config[key]) ? idleReason(config, key) : undefined
    if (reason) add(key, `${reason} Remove it.`)
  }

  if (stored) {
    issues.push(...forbiddenChanges(CONSUMER_FIELDS, storedConsumer(stored), storedConsumer(config)))
    if (stored.deliver_subject && !c.deliver_subject) return [{ field: 'deliver_subject', message: 'A push consumer cannot become a pull consumer.' }]
  } else {
    if (!c.name && !c.ephemeral) add('name', 'Enter a name, or turn Ephemeral on to let NATS choose one.', true)
    else if (NAME_FORBIDDEN.test(c.name)) add('name', "A consumer name cannot contain spaces, '.', '*', '>', '/' or '\\'.")
    else if (taken.includes(c.name)) add('name', `The stream has a consumer "${c.name}" already.`)
  }

  const filters = c.filter_subjects ?? []
  for (const [index, filter] of filters.entries()) {
    const wrong = subjectRowError(filter)
    const other = filters.slice(index + 1).find((next) => subjectsOverlap(filter, next))
    if (wrong) add('filter_subjects', `Subject "${filter}": ${wrong}`)
    else if (other !== undefined) add('filter_subjects', other === filter ? `"${filter}" is there twice.` : `"${filter}" and "${other}" overlap.`)
  }

  if (c.deliver_policy === 'by_start_sequence' && !c.opt_start_seq) add('opt_start_seq', 'Enter the sequence to start with.', true)
  if (c.deliver_policy === 'by_start_time' && !c.opt_start_time) add('opt_start_time', 'Enter the time to start with.', true)

  const attempts = c.max_deliver ?? -1
  if (hasBackoff(c) && attempts > 0 && attempts < c.backoff!.length) {
    add('max_deliver', `Needs at least ${c.backoff!.length}, an attempt for each Backoff interval.`)
  }
  const share = c.sample_freq ?? ''
  if (share && (!/^\d+%?$/.test(share) || parseInt(share, 10) > 100)) add('sample_freq', 'Enter a share from 0 to 100, like 50%.')

  if (c.deliver_subject && (subjectRowError(c.deliver_subject) || /[*>]/.test(c.deliver_subject))) {
    add('deliver_subject', subjectRowError(c.deliver_subject) ?? 'Enter a subject without wildcards.')
  }
  if (c.flow_control && !c.idle_heartbeat) add('flow_control', 'Needs an Idle Heartbeat.')

  if (c.priority_policy === 'prioritized' && prioritizedUnsupported) add('priority_policy', prioritizedUnsupported)
  if ((c.priority_policy ?? 'none') !== 'none' && !c.deliver_subject) {
    const groups = c.priority_groups ?? []
    const wrong = groups.find((group) => !PRIORITY_GROUP.test(group))
    if (groups.length === 0) add('priority_groups', 'Add at least one group.', true)
    if (wrong !== undefined) add('priority_groups', `"${wrong}": use up to 16 letters, digits or / _ = -.`)
  }
  return issues
}

/** What NATS takes without a word though it can hardly be meant. */
export function consumerWarnings(config: Settings, stream: StreamInfo | undefined, isNew: boolean): string[] {
  if (!stream) return []
  const c = cleanConsumer(config)
  const warnings: string[] = []
  const lost = (c.filter_subjects ?? []).filter((filter) => !subjectRowError(filter) && isOutOfReach([filter], stream))
  if (lost.length > 0) {
    warnings.push(
      `Stream ${stream.name} takes ${stream.subjects.join(', ')}, and none of it matches ${lost.join(', ')}. ` +
        `Nothing will come from ${lost.length === 1 ? 'this filter' : 'these filters'}.`,
    )
  }
  const last = stream.state?.last_seq ?? 0
  const start = Number(c.opt_start_seq ?? 0)
  if (isNew && stream.state && start > last + 1) {
    warnings.push(
      `Stream ${stream.name} is at message #${last}. A start at #${start} leaves out the ${plural(start - last - 1, 'message', undefined, formatCount)} before it.`,
    )
  }
  return warnings
}

/** The keys NATS knows for a consumer, apart from those that go by another name here. */
export const KNOWN_KEYS: ReadonlySet<string> = new Set([...fieldKeys(CONSUMER_FIELDS), 'durable_name', 'filter_subject', 'pause_until'])
