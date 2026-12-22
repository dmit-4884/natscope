import { coversSubject } from '@/shared/domain/subjectMatch'
import type { ConsumerInfo } from '@/types/nats'
import type { ConsumerCreateRequest, ConsumerUpdateRequest } from '@/types/management'
import { changedFields } from '@/utils/changedFields'

export const defaultConsumerConfig: ConsumerCreateRequest = {
  name: '',
  ephemeral: false,
  deliver_policy: 'all',
  ack_policy: 'explicit',
  replay_policy: 'instant',
  max_ack_pending: 1000,
  max_waiting: 512,
}

const CONSUMER_NAME_FORBIDDEN = /[\s.*>/\\]/

export function consumerNameError(name: string | undefined): string | undefined {
  return CONSUMER_NAME_FORBIDDEN.test(name?.trim() ?? '')
    ? "A consumer name cannot contain spaces, '.', '*', '>', '/' or '\\'."
    : undefined
}

export function consumerToConfig(consumer: ConsumerInfo): ConsumerCreateRequest {
  return {
    name: consumer.name,
    durable_name: consumer.config?.durable_name,
    ephemeral: !consumer.config?.durable_name,
    description: consumer.config?.description || '',
    deliver_policy: (consumer.config?.deliver_policy?.toLowerCase() || 'all') as ConsumerCreateRequest['deliver_policy'],
    opt_start_seq: consumer.config?.opt_start_seq,
    opt_start_time: consumer.config?.opt_start_time,
    ack_policy: (consumer.config?.ack_policy?.toLowerCase() || 'explicit') as 'none' | 'all' | 'explicit',
    ack_wait: consumer.config?.ack_wait,
    max_deliver: consumer.config?.max_deliver,
    backoff: consumer.config?.backoff,
    filter_subject: consumer.config?.filter_subject,
    filter_subjects: consumer.config?.filter_subjects,
    replay_policy: (consumer.config?.replay_policy?.toLowerCase() || 'instant') as 'instant' | 'original',
    rate_limit_bps: consumer.config?.rate_limit_bps,
    sample_freq: consumer.config?.sample_freq,
    max_waiting: consumer.config?.max_waiting,
    max_ack_pending: consumer.config?.max_ack_pending,
    headers_only: consumer.config?.headers_only,
    max_batch: consumer.config?.max_batch,
    max_bytes: consumer.config?.max_bytes,
    max_expires: consumer.config?.max_expires,
    inactive_threshold: consumer.config?.inactive_threshold,
    num_replicas: consumer.config?.num_replicas,
    memory_storage: consumer.config?.mem_storage,
    flow_control: consumer.config?.flow_control,
    idle_heartbeat: consumer.config?.idle_heartbeat,
    deliver_subject: consumer.config?.deliver_subject,
    deliver_group: consumer.config?.deliver_group,
    metadata: consumer.config?.metadata,
    priority_policy: consumer.config?.priority_policy ?? 'none',
    priority_groups: consumer.config?.priority_groups,
    priority_timeout: consumer.config?.priority_timeout,
  }
}

type ConsumerPriorityUpdate = Pick<ConsumerUpdateRequest, 'priority_policy' | 'priority_groups' | 'priority_timeout'>

function diffConsumerPriority(original: ConsumerCreateRequest, next: ConsumerCreateRequest): ConsumerPriorityUpdate {
  const policy = next.priority_policy ?? 'none'
  const out: ConsumerPriorityUpdate = {}
  if (policy !== (original.priority_policy ?? 'none')) out.priority_policy = policy
  if (policy === 'none') return out

  const groups = (next.priority_groups ?? []).filter((g) => g !== '')
  const originalGroups = original.priority_groups ?? []
  const groupsChanged = groups.length !== originalGroups.length || groups.some((g, i) => g !== originalGroups[i])
  if (groupsChanged && groups.length > 0) out.priority_groups = groups
  if ((next.priority_timeout ?? 0) !== (original.priority_timeout ?? 0)) out.priority_timeout = next.priority_timeout ?? 0
  return out
}

type ConsumerFilterUpdate = Pick<ConsumerUpdateRequest, 'filter_subject' | 'filter_subjects'>

function diffConsumerFilters(
  original: ConsumerCreateRequest,
  next: ConsumerCreateRequest,
): ConsumerFilterUpdate {
  const nextSubjects = (next.filter_subjects ?? []).filter((s) => s !== '')
  const originalSubjects = (original.filter_subjects ?? []).filter((s) => s !== '')
  const nextSubject = next.filter_subject ?? ''
  const originalSubject = original.filter_subject ?? ''

  if (nextSubjects.length > 0) {
    const unchanged =
      nextSubjects.length === originalSubjects.length &&
      nextSubjects.every((s, i) => s === originalSubjects[i])
    return unchanged ? {} : { filter_subjects: nextSubjects }
  }
  if (originalSubjects.length > 0 || nextSubject !== originalSubject) {
    return { filter_subject: nextSubject }
  }
  return {}
}

const PLAIN_UPDATE_KEYS = [
  'description',
  'ack_wait',
  'max_deliver',
  'max_ack_pending',
  'max_waiting',
  'rate_limit_bps',
  'sample_freq',
  'inactive_threshold',
  'backoff',
  'max_batch',
  'max_bytes',
  'max_expires',
  'metadata',
] as const

const pickPlain = (config: ConsumerCreateRequest): ConsumerUpdateRequest =>
  Object.fromEntries(PLAIN_UPDATE_KEYS.map((key) => [key, config[key]]))

/**
 * The update to send: only what differs between `base`, the config the edit started from, and `next`. The server leaves an
 * absent setting alone, so a change somebody else made meanwhile stays.
 */
export function toConsumerUpdateRequest(base: ConsumerCreateRequest, next: ConsumerCreateRequest): ConsumerUpdateRequest {
  return {
    ...changedFields(pickPlain(base), pickPlain(next)),
    ...(base.backoff?.length && !next.backoff?.length ? { backoff: [] } : {}),
    ...(Object.keys(base.metadata ?? {}).length > 0 && !next.metadata ? { metadata: {} } : {}),
    ...diffConsumerFilters(base, next),
    ...diffConsumerPriority(base, next),
  }
}

/** The config after the update: a new filter of one kind removes the other, and no priority policy means no groups or timeout. */
export function applyConsumerUpdate(current: ConsumerCreateRequest, update: ConsumerUpdateRequest): ConsumerCreateRequest {
  const next = { ...current, ...update }
  if (update.filter_subjects?.length) next.filter_subject = undefined
  else if (update.filter_subject !== undefined) next.filter_subjects = undefined
  if (update.priority_policy === 'none') {
    next.priority_groups = undefined
    next.priority_timeout = undefined
  }
  return next
}

export function getFilterSubjectsArray(consumer: ConsumerInfo): string[] {
  if (consumer.config?.filter_subjects && consumer.config.filter_subjects.length > 0) {
    return consumer.config.filter_subjects
  }
  if (consumer.config?.filter_subject) {
    return [consumer.config.filter_subject]
  }
  return []
}

export function seesWholeStream(consumer: ConsumerInfo, streamSubjects: string[] | undefined): boolean {
  const filters = getFilterSubjectsArray(consumer)
  if (filters.length === 0) return true
  const subjects = streamSubjects && streamSubjects.length > 0 ? streamSubjects : ['>']
  return subjects.every((subject) => filters.some((filter) => coversSubject(filter, subject)))
}

export function parseResetSequence(raw: string | undefined): number | undefined | null {
  const value = raw?.trim() ?? ''
  if (value === '') return undefined
  if (!/^\d+$/.test(value)) return null
  const seq = Number(value)
  return seq > 0 && Number.isSafeInteger(seq) ? seq : null
}
