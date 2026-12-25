import type { z } from 'zod'
import { NS_PER_MS, NS_PER_SECOND } from '@/utils/duration'
import type { FormSection } from '@/components/common/forms/ConfigForm'
import { ONLY_AT_CREATION, schemaOf, type FieldDef, type FieldSet } from '@/components/common/forms/fields'
import type { ConsumerCreateRequest } from '@/types/management'
import { acceptingInfo } from '@/utils/jsonConfig'
import { INT32_MAX, INT64_MAX, UINT64_MAX } from '@/utils/numbers'
import { shellQuote as sq } from '@/utils/shell'
import { ownMetadata } from '../config/streamConfigUtils'

type SectionKey = 'basic' | 'delivery' | 'ack' | 'pull' | 'push' | 'priority' | 'storage' | 'metadata'

export const CONSUMER_SECTIONS: Record<SectionKey, FormSection> = {
  basic: { label: 'Basic Configuration', layout: 'column' },
  delivery: { label: 'Delivery', layout: 'column' },
  ack: { label: 'Acknowledgement', layout: 'grid' },
  push: { label: 'Push Delivery', layout: 'column' },
  pull: { label: 'Pull Limits', layout: 'grid' },
  priority: { label: 'Priority Groups', layout: 'column' },
  storage: { label: 'Lifetime & Storage', layout: 'grid' },
  metadata: { label: 'Metadata' },
}


type Def = FieldDef<ConsumerCreateRequest>

const pullLimit = (label: string, cli: string, help: string, refusal: RegExp, rest: Partial<Def> = {}): Def => ({
  label, kind: 'number', section: 'pull', help: `${help} 0 for no limit.`, max: INT32_MAX, cli, refusal, ...rest,
})

const DELIVER_FLAGS: Record<string, string> = { all: 'all', last: 'last', new: 'new', last_per_subject: 'subject' }

export const CONSUMER_FIELDS: FieldSet<ConsumerCreateRequest> = {
  name: {
    label: 'Name', kind: 'text', section: 'basic', placeholder: 'my-consumer', help: 'Unique on the stream. NATS chooses one for an ephemeral consumer without it.',
    locked: ONLY_AT_CREATION, refusal: /consumer (name|already exists)|with this name/i,
  },
  ephemeral: {
    label: 'Ephemeral', kind: 'flag', section: 'basic', help: 'The server removes the consumer once nobody has used it for the Inactive Threshold. A durable one stays until somebody deletes it.',
    locked: ONLY_AT_CREATION, cli: 'ephemeral',
  },
  description: { label: 'Description', kind: 'text', section: 'basic', placeholder: 'Optional description', cli: 'description', refusal: /description/i },
  filter_subjects: {
    label: 'Filter Subjects', kind: 'subjects', section: 'basic', help: 'Delivers only the messages on these subjects (wildcards * and >). Empty for every subject. More than one requires NATS 2.10+.',
    // The CLI splits a value at its commas.
    cli: (subjects: string[]) => (subjects.some((s) => s.includes(',')) ? null : subjects.map((s) => `--filter=${sq(s)}`)),
    refusal: /filter/i,
  },
  deliver_policy: {
    label: 'Deliver Policy', kind: 'choice', section: 'delivery', help: 'The message a new consumer starts with.',
    options: [
      { value: 'all', label: 'All' },
      { value: 'last', label: 'Last' },
      { value: 'new', label: 'New' },
      { value: 'by_start_sequence', label: 'By Start Sequence' },
      { value: 'by_start_time', label: 'By Start Time' },
      { value: 'last_per_subject', label: 'Last Per Subject' },
    ],
    locked: ONLY_AT_CREATION,
    // The flag takes a sequence too, which the next setting gives, but no point in time.
    cli: (policy: string) => (policy === 'by_start_sequence' ? [] : policy in DELIVER_FLAGS ? [`--deliver=${DELIVER_FLAGS[policy]}`] : null),
    refusal: /deliver(y)? policy/i,
  },
  opt_start_seq: {
    label: 'Start Sequence', kind: 'number', section: 'delivery', min: 1, max: UINT64_MAX, help: 'The first message to deliver.',
    locked: ONLY_AT_CREATION, cli: 'deliver', refusal: /start sequence/i,
  },
  opt_start_time: {
    label: 'Start Time', kind: 'time', section: 'delivery', help: 'Delivers the messages stored from this moment on.',
    locked: ONLY_AT_CREATION, cli: () => null, refusal: /start time/i,
  },
  replay_policy: {
    label: 'Replay Policy', kind: 'choice', section: 'delivery', help: 'Instant delivers as fast as possible, Original with the pauses the messages came with.',
    options: [{ value: 'instant', label: 'Instant' }, { value: 'original', label: 'Original' }],
    locked: ONLY_AT_CREATION, cli: 'replay', refusal: /replay/i,
  },
  headers_only: { label: 'Headers Only', kind: 'flag', section: 'delivery', help: 'Delivers the messages without their bodies.', cli: 'headers-only', cliOff: 'no-headers-only' },
  ack_policy: {
    label: 'Ack Policy', kind: 'choice', section: 'ack', help: 'Explicit wants an ack for each message. With All, one ack covers all before it. None wants no acks.',
    options: [{ value: 'explicit', label: 'Explicit' }, { value: 'all', label: 'All' }, { value: 'none', label: 'None' }],
    // For a push consumer the CLI takes none unless told.
    locked: ONLY_AT_CREATION, cli: 'ack', cliOff: 'ack=explicit', refusal: /ack policy|explicit ack/i,
  },
  ack_wait: {
    label: 'Ack Wait', kind: 'duration', section: 'ack', fallback: 30 * NS_PER_SECOND, help: 'How long a client may take to ack before the message goes out again. 0 for the default, 30s.',
    cli: 'wait', refusal: /ack wait/i,
  },
  backoff: {
    label: 'Backoff', kind: 'durations', section: 'ack', help: 'The wait before each redelivery, like 1s, 30s, 5m. The last one repeats. Takes the place of Ack Wait.',
    // The CLI only computes intervals of its own.
    cli: () => null, refusal: /backoff/i,
  },
  max_deliver: {
    label: 'Max Deliver', kind: 'number', section: 'ack', min: 1, max: INT32_MAX, unlimited: true, help: 'Attempts to deliver a message before the consumer gives up on it. -1 for no limit.',
    cli: 'max-deliver', refusal: /max deliver/i,
  },
  max_ack_pending: {
    label: 'Max Ack Pending', kind: 'number', section: 'ack', min: 1, max: INT32_MAX, unlimited: true, fallback: 1000,
    help: 'Messages that may wait for an ack; at the limit nothing new goes out. -1 for no limit.',
    // The CLI makes 1000 of -1.
    cli: (limit: number) => (limit === -1 ? null : [`--max-pending=${limit}`]), refusal: /max ack pending|max pending ack/i,
  },
  sample_freq: {
    label: 'Sample Frequency', kind: 'text', section: 'ack', placeholder: '50%', help: 'The share of acks NATS reports in its advisories, 0 to 100%. Empty for none.',
    cli: (share: string) => [`--sample=${share.replace('%', '')}`], refusal: /sampl/i,
  },
  deliver_subject: {
    label: 'Deliver Subject', kind: 'text', section: 'push', placeholder: 'my.delivery.subject',
    help: 'Makes a push consumer: the server sends the messages to this subject. Empty for a pull consumer, whose clients ask for messages.',
    locked: (stored) => (stored.deliver_subject ? undefined : 'A pull consumer cannot become a push consumer.'),
    cli: 'target', cliOff: 'pull', refusal: /deliver subject|push based|pull based|cycle/i,
  },
  deliver_group: { label: 'Deliver Group', kind: 'text', section: 'push', placeholder: 'Optional queue group', help: 'The members of this queue group share the messages.', cli: 'deliver-group', refusal: /deliver group/i },
  idle_heartbeat: {
    label: 'Idle Heartbeat', kind: 'duration', section: 'push', min: 100 * NS_PER_MS, help: 'How often the server says that it is there while it has nothing to deliver. 0 for never.',
    locked: ONLY_AT_CREATION, cli: 'heartbeat', refusal: /heart ?beat/i,
  },
  flow_control: {
    label: 'Flow Control', kind: 'flag', section: 'push', help: 'The server slows down for a subscriber that falls behind. Needs an Idle Heartbeat.',
    locked: ONLY_AT_CREATION, cli: 'flow-control', refusal: /flow control/i,
  },
  rate_limit_bps: { label: 'Rate Limit (bps)', kind: 'number', section: 'push', max: UINT64_MAX, help: 'Bits per second. 0 for no limit.', cli: 'bps', refusal: /rate limit/i },
  max_waiting: {
    label: 'Max Waiting', kind: 'number', section: 'pull', min: 1, max: INT32_MAX, fallback: 512, help: 'Pull requests that may wait at the same time.',
    locked: ONLY_AT_CREATION, cli: 'max-waiting', refusal: /max waiting/i,
  },
  max_batch: pullLimit('Max Batch', 'max-pull-batch', 'Messages one pull request may ask for.', /max.*batch/i),
  max_bytes: pullLimit('Max Bytes', 'max-pull-bytes', 'Bytes one pull request may ask for.', /max.*bytes/i, { kind: 'bytes', max: INT64_MAX }),
  max_expires: pullLimit('Max Expires', 'max-pull-expire', 'The longest a pull request may wait.', /expire/i, { kind: 'duration', min: NS_PER_MS, max: undefined }),
  priority_policy: {
    label: 'Priority Policy', kind: 'choice', section: 'priority', requires: 'priorityGroups',
    help: 'Pull requests name a group. Pinned client sends everything to one client until it goes idle, Overflow serves a client only when others fall behind, Prioritized prefers clients with a lower number.',
    options: [
      { value: 'none', label: 'None' },
      { value: 'pinned_client', label: 'Pinned client' },
      { value: 'overflow', label: 'Overflow' },
      { value: 'prioritized', label: 'Prioritized' },
    ],
    // The flags of the groups name the policy.
    cli: () => [], refusal: /priority ?policy/i,
  },
  priority_groups: {
    label: 'Groups', kind: 'texts', section: 'priority', placeholder: 'jobs', help: 'Up to 16 letters, digits or / _ = - each.', refusal: /priority ?groups?/i,
  },
  priority_timeout: {
    label: 'Pinned TTL', kind: 'duration', section: 'priority', min: NS_PER_SECOND, fallback: 120 * NS_PER_SECOND, help: 'How long the pinned client may be idle before another one takes its place. 0 for the default, 2m.',
    cli: 'pinned-ttl', refusal: /pinned ttl/i,
  },
  inactive_threshold: {
    label: 'Inactive Threshold', kind: 'duration', section: 'storage', min: NS_PER_MS, help: 'Removes the consumer once nobody has used it for this long, a durable one too. 0 for the default: 5s for an ephemeral consumer, never for a durable one.',
    cli: 'inactive-threshold', refusal: /inactive/i,
  },
  num_replicas: { label: 'Replicas', kind: 'number', section: 'storage', max: 5, help: 'Copies of its state in the cluster. 0 for as many as the stream has.', cli: 'replicas', refusal: /replica/i },
  mem_storage: { label: 'Memory Storage', kind: 'flag', section: 'storage', help: 'Keeps its state in memory instead of the storage of the stream.', locked: ONLY_AT_CREATION, cli: 'memory', refusal: /storage/i },
  metadata: {
    label: 'Metadata', kind: 'labels', section: 'metadata', help: 'Your own keys and values. NATS adds its own under _nats.',
    // The CLI ends the key at the first =.
    cli: (labels: Record<string, string>) =>
      Object.keys(labels).some((key) => key.includes('=')) ? null : Object.entries(labels).map(([key, value]) => `--metadata=${sq(`${key}=${value}`)}`),
    refusal: /metadata/i,
  },
}

/** A configuration as NATS tells it, in the names of the form. What NATS wrote into it by itself is no setting. */
function inOurNames(value: Record<string, unknown>, isInfo: boolean, context: z.RefinementCtx): unknown {
  const { durable_name: durable, filter_subject: filter, pause_until: paused, ...config } = value
  if (typeof paused === 'string' && Date.parse(paused) > Date.now()) {
    const message = 'is not a setting of this form: remove it, and use Pause on the consumer'
    context.addIssue({ code: 'custom', path: ['pause_until'], message, input: value })
  }
  // NATS marks what it stored, so its answer is known without the rest of the info too.
  const isStored = isInfo || Object.keys(config.metadata ?? {}).some((key) => key.startsWith('_nats.'))
  if (durable || isStored) Object.assign(config, { name: config.name ?? durable, ephemeral: !durable })
  if (filter) config.filter_subjects = [filter]
  if (Array.isArray(config.backoff) && config.backoff.length > 0 && config.ack_wait === config.backoff[0]) delete config.ack_wait
  if (typeof config.metadata === 'object') config.metadata = ownMetadata(config.metadata as Record<string, string>)
  return config
}

/** Takes what the JSON view writes, and what `nats consumer info --json` prints. */
export const consumerConfigSchema = acceptingInfo(schemaOf(CONSUMER_FIELDS, 'name'), inOurNames)
