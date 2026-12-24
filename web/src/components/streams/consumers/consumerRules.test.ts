import { describe, it, expect } from 'vitest'
import type { ConsumerCreateRequest } from '@/types/management'
import type { ConsumerInfo, StreamInfo } from '@/types/nats'
import { applyConsumerPatch, cleanConsumer, consumerIssuesOf, consumerPatch, consumerSettings, consumerWarnings, storedConsumer } from './consumerRules'

const S = 1_000_000_000

const info = (config: ConsumerInfo['config']): ConsumerInfo => ({ name: 'worker', num_pending: 0, num_ack_pending: 0, config })
/** A consumer with everything at its default, as NATS reports it. */
const PLAIN = {
  durable_name: 'worker', deliver_policy: 'all', ack_policy: 'explicit', replay_policy: 'instant',
  ack_wait: 30 * S, max_deliver: -1, max_ack_pending: 1000, max_waiting: 512, num_replicas: 0,
}
const problems = (config: Partial<ConsumerCreateRequest>, stored: ConsumerCreateRequest | null = null) =>
  consumerIssuesOf({ name: 'worker', ...config }, { stored, taken: ['billing'] }).map(({ field, message }) => `${field}: ${message}`)

describe('consumerSettings', () => {
  it('tells an ephemeral consumer by its missing durable name', () => {
    expect(consumerSettings(info({ ...PLAIN, durable_name: undefined })).ephemeral).toBe(true)
    expect(consumerSettings(info(PLAIN)).ephemeral).toBe(false)
  })

  it('has one list for one filter and for several, and leaves out what NATS wrote into the metadata', () => {
    expect(consumerSettings(info({ filter_subject: 'orders.>' })).filter_subjects).toEqual(['orders.>'])
    expect(consumerSettings(info({ filter_subjects: ['a', 'b'] })).filter_subjects).toEqual(['a', 'b'])
    expect(consumerSettings(info({ metadata: { '_nats.ver': '2.15.3', team: 'core' } })).metadata).toEqual({ team: 'core' })
  })

  it('says nothing about settings at their default', () => {
    expect(storedConsumer(consumerSettings(info(PLAIN)))).toEqual({ name: 'worker' })
  })
})

describe('cleanConsumer', () => {
  it('sends no pull settings for a push consumer, and none of push for a pull consumer', () => {
    const mixed = { name: 'worker', max_waiting: 100, max_batch: 5, priority_policy: 'overflow', priority_groups: ['jobs'], deliver_group: 'g', rate_limit_bps: 9 } as const
    expect(cleanConsumer({ ...mixed, priority_groups: ['jobs'], deliver_subject: 'to.me' })).toEqual({
      name: 'worker', deliver_subject: 'to.me', deliver_group: 'g', rate_limit_bps: 9, filter_subjects: [],
    })
    expect(cleanConsumer({ ...mixed, priority_groups: ['jobs'] })).toEqual({
      name: 'worker', max_waiting: 100, max_batch: 5, priority_policy: 'overflow', priority_groups: ['jobs'], filter_subjects: [],
    })
  })

  it('leaves Ack Wait to Backoff', () => {
    expect(cleanConsumer({ name: 'w', ack_wait: 60 * S, backoff: [S, 5 * S] })).not.toHaveProperty('ack_wait')
    expect(storedConsumer({ name: 'w', ack_wait: 60 * S, backoff: [S, 5 * S] }).ack_wait).toBe(S)
  })
})

describe('consumerPatch', () => {
  const base = consumerSettings(info({ ...PLAIN, filter_subject: 'orders.>', rate_limit_bps: undefined }))

  it('holds only what changed', () => {
    expect(consumerPatch(base, base)).toEqual({})
    expect(consumerPatch(base, { ...base, max_deliver: 5, rate_limit_bps: 0 })).toEqual({ max_deliver: 5 })
  })

  it('replaces the filters as a whole, without blank rows', () => {
    expect(consumerPatch(base, { ...base, filter_subjects: ['orders.a', ' ', 'orders.b'] })).toEqual({ filter_subjects: ['orders.a', 'orders.b'] })
    expect(consumerPatch(base, { ...base, filter_subjects: [''] })).toEqual({ filter_subjects: [] })
  })

  it('does not ask for an Ack Wait that Backoff takes over', () => {
    const next = { ...base, ack_wait: 60 * S, backoff: [S, 5 * S] }
    expect(consumerPatch(base, next)).toEqual({ backoff: [S, 5 * S] })
    expect(applyConsumerPatch(base, consumerPatch(base, next))).toMatchObject({ ack_wait: S, backoff: [S, 5 * S] })
  })

  it('takes the groups and the timeout along when the priority policy goes', () => {
    const pinned: ConsumerCreateRequest = { ...base, priority_policy: 'pinned_client', priority_groups: ['jobs'], priority_timeout: 60 * S }
    const patch = consumerPatch(pinned, { ...pinned, priority_policy: 'none' })
    expect(patch).toMatchObject({ priority_policy: 'none', priority_groups: [] })
    expect(applyConsumerPatch(pinned, patch)).toEqual({ name: 'worker', filter_subjects: ['orders.>'] })
  })
})

describe('consumerIssuesOf', () => {
  it('wants a name, except for an ephemeral consumer', () => {
    expect(problems({ name: ' ' })[0]).toContain('name: Enter a name')
    expect(problems({ name: '', ephemeral: true })).toEqual([])
    expect(problems({ name: 'a.b' })[0]).toContain('cannot contain')
    expect(problems({ name: 'billing' })).toEqual(['name: The stream has a consumer "billing" already.'])
  })

  it.each([
    [{ filter_subjects: ['orders.>', 'orders.a'] }, 'filter_subjects: "orders.>" and "orders.a" overlap.'],
    [{ filter_subjects: ['orders..a'] }, 'filter_subjects: Subject "orders..a": A subject cannot have empty parts'],
    [{ deliver_policy: 'by_start_time' }, 'opt_start_time: Enter the time'],
    [{ max_deliver: 1, backoff: [S, 5 * S] }, 'max_deliver: Needs at least 2'],
    [{ sample_freq: '150%' }, 'sample_freq: Enter a share'],
    [{ sample_freq: 'half' }, 'sample_freq: Enter a share'],
    [{ deliver_subject: 'to.*' }, 'deliver_subject: Enter a subject without wildcards.'],
    [{ deliver_subject: 'to.me', flow_control: true }, 'flow_control: Needs an Idle Heartbeat.'],
    [{ priority_policy: 'overflow' }, 'priority_groups: Add at least one group.'],
    [{ priority_policy: 'overflow', priority_groups: ['a b'] }, 'priority_groups: "a b"'],
  ] as [Partial<ConsumerCreateRequest>, string][])('finds what NATS refuses in %j', (config, expected) => {
    expect(problems(config)).toHaveLength(1)
    expect(problems(config)[0]).toContain(expected)
  })

  it('takes as many attempts as Backoff has intervals, and any number without a limit', () => {
    expect(problems({ max_deliver: 2, backoff: [S, 5 * S] })).toEqual([])
    expect(problems({ backoff: [S, 5 * S] })).toEqual([])
  })

  it('lets an edit change what NATS lets change, and names the rest', () => {
    const pull = consumerSettings(info(PLAIN))
    expect(problems({ ...pull, headers_only: true, num_replicas: 3, max_ack_pending: 5 }, pull)).toEqual([])
    expect(problems({ ...pull, max_waiting: 100 }, pull)).toEqual(['max_waiting: Cannot be changed after creation.'])
    expect(problems({ ...pull, deliver_subject: 'to.me' }, pull)).toEqual(['deliver_subject: A pull consumer cannot become a push consumer.'])

    const push = consumerSettings(info({ ...PLAIN, max_waiting: undefined, deliver_subject: 'to.a' }))
    expect(problems({ ...push, deliver_subject: 'to.b', deliver_group: 'g' }, push)).toEqual([])
    expect(problems({ ...push, deliver_subject: '' }, push)).toEqual(['deliver_subject: A push consumer cannot become a pull consumer.'])
  })
})

describe('settings that mean nothing next to the others', () => {
  it.each([
    [{ backoff: [S, 5 * S], ack_wait: 60 * S }, 'ack_wait: Backoff takes its place'],
    [{ opt_start_seq: 40 }, 'opt_start_seq: Needs the Deliver Policy By Start Sequence.'],
    [{ deliver_group: 'g' }, 'deliver_group: Applies to push consumers only'],
    [{ deliver_subject: 'to.me', max_batch: 5 }, 'max_batch: Applies to pull consumers only'],
    [{ priority_groups: ['jobs'] }, 'priority_groups: Needs a Priority Policy.'],
  ] as [Partial<ConsumerCreateRequest>, string][])('are named instead of dropped without a word: %j', (config, expected) => {
    expect(problems(config)).toHaveLength(1)
    expect(problems(config)[0]).toContain(expected)
  })

  it('are no fault of a consumer NATS filled in itself', () => {
    const stored = consumerSettings(info({ ...PLAIN, backoff: [S, 5 * S], ack_wait: S }))
    expect(problems(stored, stored)).toEqual([])
    expect(consumerPatch(stored, { ...stored, max_deliver: 5 })).toEqual({ max_deliver: 5 })
  })
})

describe('consumerWarnings', () => {
  const stream = {
    name: 'PAYMENTS', subjects: ['payments.>'], config: { name: 'PAYMENTS' }, state: { first_seq: 1, last_seq: 1200 },
  } as StreamInfo

  it('names the filters that match no subject of the stream', () => {
    expect(consumerWarnings({ name: 'w', filter_subjects: ['payment.created'] }, stream, true)).toEqual([
      'Stream PAYMENTS takes payments.>, and none of it matches payment.created. Nothing will come from this filter.',
    ])
    expect(consumerWarnings({ name: 'w', filter_subjects: ['payments.created'] }, stream, true)).toEqual([])
    expect(consumerWarnings({ name: 'w', filter_subjects: ['x'] }, { ...stream, config: { ...stream.config, sources: [{ name: 'X' }] } }, true)).toEqual([])
    const transformed = { ...stream, config: { ...stream.config, subject_transform: { src: 'payments.>', dest: 'x.>' } } }
    expect(consumerWarnings({ name: 'w', filter_subjects: ['x.a'] }, transformed, true)).toEqual([])
    expect(consumerWarnings({ name: 'w', filter_subjects: ['payments.a'] }, transformed, true)[0]).toContain('stores its messages on x.>, and none of it matches payments.a')
    const renamed = (dest: string, src = 'payments.*') => ({ ...stream, config: { ...stream.config, subject_transform: { src, dest } } })
    // Messages the transform leaves alone keep their subject.
    expect(consumerWarnings({ name: 'w', filter_subjects: ['payments.a.b'] }, renamed('x.$1'), true)).toEqual([])
    expect(consumerWarnings({ name: 'w', filter_subjects: ['x.a.b'] }, renamed('x.{{wildcard(1)}}.{{partition(3,1)}}', 'payments.>'), true)).toEqual([])
    expect(consumerWarnings({ name: 'w', filter_subjects: ['x.a'] }, renamed('x.{{wildcard(1)}}.{{partition(3, 1)}}', 'payments.>'), true)).toHaveLength(1)
    // How many parts a split makes nobody knows beforehand.
    expect(consumerWarnings({ name: 'w', filter_subjects: ['y'] }, renamed('x.{{split(1,-)}}', 'payments.>'), true)).toEqual([])
  })

  it('says what a start beyond the end leaves out', () => {
    const far: ConsumerCreateRequest = { name: 'w', deliver_policy: 'by_start_sequence', opt_start_seq: 99_999 }
    expect(consumerWarnings(far, stream, true)[0]).toContain('leaves out the 98,798 messages before it')
    expect(consumerWarnings({ ...far, opt_start_seq: 1201 }, stream, true)).toEqual([])
    expect(consumerWarnings(far, stream, false)).toEqual([])
  })
})
