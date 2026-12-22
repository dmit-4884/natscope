import { describe, it, expect } from 'vitest'
import { create } from '@bufbuild/protobuf'
import { DurationSchema, TimestampSchema } from '@bufbuild/protobuf/wkt'
import { ConsumerInfoSchema, StreamInfoSchema } from '../gen/types/nats/nats_stream_pb'
import { toConsumerInfo, toStreamInfo } from './streams'

describe('toStreamInfo cluster replicas', () => {
  it('maps whether each replica is offline and how far it lags', () => {
    const info = toStreamInfo(
      create(StreamInfoSchema, {
        cluster: {
          name: 'hub',
          leader: 'hub-2',
          replicas: [
            { name: 'hub-1', current: true, active: create(DurationSchema, { nanos: 170_000_000 }) },
            { name: 'hub-3', offline: true, lag: 42n, active: create(DurationSchema, { seconds: 34_710n }) },
          ],
        },
      }),
    )

    expect(info.cluster?.replicas).toEqual([
      { name: 'hub-1', current: true, offline: false, active: 170_000_000, lag: 0 },
      { name: 'hub-3', current: false, offline: true, active: 34_710_000_000_000, lag: 42 },
    ])
  })
})

describe('toStreamInfo direct access', () => {
  it('keeps a stream with direct access off apart from one that never said', () => {
    expect(toStreamInfo(create(StreamInfoSchema, { config: { allowDirect: false } })).config.allow_direct).toBe(false)
    expect(toStreamInfo(create(StreamInfoSchema, { config: { allowDirect: true } })).config.allow_direct).toBe(true)
  })
})

describe('toStreamInfo sources', () => {
  it('keeps the start time of a source to the nanosecond', () => {
    const info = toStreamInfo(
      create(StreamInfoSchema, {
        config: { sources: [{ name: 'ORDERS', optStartTime: create(TimestampSchema, { seconds: 1_785_492_000n, nanos: 123_456_789 }) }] },
      }),
    )

    expect(info.config.sources).toEqual([{ name: 'ORDERS', opt_start_time: '2026-07-31T10:00:00.123456789Z' }])
  })

  it('reads a cleared subject transform as none', () => {
    const info = toStreamInfo(create(StreamInfoSchema, { config: { subjectTransform: {} } }))

    expect(info.config.subject_transform).toBeUndefined()
  })
})

describe('toConsumerInfo pause', () => {
  it('reads the pause and when it lifts from the contract, without the raw JSON', () => {
    const info = toConsumerInfo(
      create(ConsumerInfoSchema, { name: 'audit', paused: true, pauseUntil: create(TimestampSchema, { seconds: 1_785_492_000n }) }),
    )

    expect(info.paused).toBe(true)
    expect(info.pause_until).toBe('2026-07-31T10:00:00.000Z')
    expect(info.raw).toBeUndefined()
  })

  it('reports a running consumer as not paused', () => {
    const info = toConsumerInfo(create(ConsumerInfoSchema, { name: 'billing' }))

    expect(info.paused).toBe(false)
    expect(info.pause_until).toBeUndefined()
  })
})

describe('toConsumerInfo priority groups', () => {
  it('maps the priority settings and the pinned client', () => {
    const info = toConsumerInfo(
      create(ConsumerInfoSchema, {
        name: 'worker',
        config: {
          priorityPolicy: 3,
          priorityGroups: ['jobs'],
          pinnedTtl: create(DurationSchema, { seconds: 120n }),
        },
        priorityGroups: [
          { group: 'jobs', pinnedClientId: 'pin-1', pinnedTs: create(TimestampSchema, { seconds: 1_790_000_000n }) },
        ],
      }),
    )

    expect(info.config?.priority_policy).toBe('prioritized')
    expect(info.config?.priority_groups).toEqual(['jobs'])
    expect(info.config?.priority_timeout).toBe(120_000_000_000)
    expect(info.priority_groups).toEqual([{ group: 'jobs', pinned_client_id: 'pin-1', pinned_ts: 1_790_000_000_000 }])
  })

  it('omits priority when the consumer has none', () => {
    const info = toConsumerInfo(create(ConsumerInfoSchema, { name: 'plain', config: {} }))

    expect(info.config?.priority_policy).toBeUndefined()
    expect(info.config?.priority_groups).toBeUndefined()
    expect(info.priority_groups).toBeUndefined()
  })

  it('names the server-created flow control ack policy', () => {
    const info = toConsumerInfo(create(ConsumerInfoSchema, { name: 'sourcing', config: { ackPolicy: 3 } }))

    expect(info.config?.ack_policy).toBe('flow_control')
  })
})

describe('toConsumerInfo activity and delivery target', () => {
  it('maps when deliveries and acks last moved, and where a push consumer delivers', () => {
    const info = toConsumerInfo(
      create(ConsumerInfoSchema, {
        name: 'pusher',
        stream: 'ORDERS',
        config: { deliverSubject: 'deliver.orders' },
        delivered: { consumer: 5n, stream: 9n, lastActive: create(TimestampSchema, { seconds: 1_790_000_100n }) },
        ackFloor: { consumer: 4n, stream: 8n, lastActive: create(TimestampSchema, { seconds: 1_790_000_000n }) },
      }),
    )

    expect(info.delivered).toEqual({ consumer_seq: 5, stream_seq: 9, last_active: 1_790_000_100_000 })
    expect(info.ack_floor).toEqual({ consumer_seq: 4, stream_seq: 8, last_active: 1_790_000_000_000 })
    expect(info.config?.deliver_subject).toBe('deliver.orders')
  })

  it('leaves the activity unset before the first delivery', () => {
    const info = toConsumerInfo(create(ConsumerInfoSchema, { name: 'idle', config: {} }))

    expect(info.delivered?.last_active).toBeUndefined()
    expect(info.ack_floor?.last_active).toBeUndefined()
    expect(info.config?.deliver_subject).toBeUndefined()
  })
})

describe('toConsumerInfo push settings', () => {
  it('keeps the deliver group and the pull byte limit', () => {
    const info = toConsumerInfo(
      create(ConsumerInfoSchema, {
        name: 'push',
        config: { deliverSubject: 'push.x', deliverGroup: 'workers', maxRequestMaxBytes: 4096n },
      }),
    )

    expect(info.config?.deliver_group).toBe('workers')
    expect(info.config?.max_bytes).toBe(4096)
  })
})
