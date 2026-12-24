import { describe, expect, it } from 'vitest'
import { refusedField, showSetting } from '@/components/common/forms/fields'
import type { StreamConfig } from '@/types/nats'
import { parseJsonConfig } from '@/utils/jsonConfig'
import { applyStreamPatch, asStored, cleanStream, streamIssues, streamPatch } from './streamRules'
import { STREAM_FIELDS, streamConfigSchema } from './streamFields'

const S = 1_000_000_000
const stream = (over: Partial<StreamConfig> = {}): StreamConfig => ({ name: 'S', subjects: ['s.>'], ...over })
const fields = (over: Partial<StreamConfig>, stored: StreamConfig | null = null) => [...new Set(streamIssues(stream(over), stored).map((issue) => issue.field))]

describe('cleanStream', () => {
  it('trims the name and subjects and leaves out what is blank or at its default', () => {
    expect(
      cleanStream({
        name: ' S ', subjects: [' s.> ', ''], description: '', max_msgs: -1, first_seq: 1, retention: 'limits', deny_purge: false,
        sources: [{ name: ' ' }], mirror: { name: '' }, placement: { cluster: '', tags: [' '] }, metadata: { '_nats.ver': '2.15' },
      }),
    ).toEqual({ name: 'S', subjects: ['s.>'] })
  })

  it('does not send the subjects of a mirror', () => {
    expect(cleanStream(stream({ mirror: { name: 'UP' } }))).toEqual({ name: 'S', mirror: { name: 'UP' } })
  })
})

describe('streamPatch', () => {
  it('holds only what changed, and the default for what was removed', () => {
    const base = stream({ deny_delete: false, max_msgs: 5, republish: { src: 'a', dest: 'b' }, metadata: { a: '1' }, sources: [{ name: 'A' }] })
    expect(streamPatch(base, { name: 'S', no_ack: true, sources: [{ name: 'A' }] })).toEqual({ subjects: [], max_msgs: -1, no_ack: true, republish: null, metadata: {} })
  })

  it('knows what NATS makes of a setting', () => {
    const stored = stream({ duplicate_window: 120 * S })
    expect(streamPatch(stored, stream({ duplicate_window: 0 }))).toEqual({})
    expect(asStored(stream({ max_age: 60 * S })).duplicate_window).toBe(60 * S)
    expect(asStored(stream({ sources: [{ name: 'A' }] })).duplicate_window).toBeUndefined()
    expect(applyStreamPatch(stored, streamPatch(stored, stream({ subject_delete_marker_ttl: S })))).toMatchObject({ allow_msg_ttl: true, allow_rollup_hdrs: true })
  })
})

describe('streamIssues', () => {
  it('takes a stream with subjects, sources or a mirror', () => {
    expect(fields({})).toEqual([])
    expect(fields({ subjects: [''], sources: [{ name: 'A' }] })).toEqual([])
    expect(fields({ subjects: [], mirror: { name: 'A' } })).toEqual([])
    expect(streamIssues({ name: '', subjects: [''] }, null).map((issue) => [issue.field, issue.missing])).toEqual([['name', true], ['subjects', true]])
  })

  it.each<[Partial<StreamConfig>, string]>([
    [{ name: 'a b' }, 'name'],
    [{ subjects: ['a..b'] }, 'subjects'],
    [{ subjects: ['a.>', 'a.b'] }, 'subjects'],
    [{ subjects: ['a', 'a'] }, 'subjects'],
    [{ subjects: ['>'] }, 'subjects'],
    [{ duplicate_window: 60 * S, max_age: S }, 'duplicate_window'],
    [{ discard_new_per_subject: true, discard: 'new' }, 'discard_new_per_subject'],
    [{ deny_purge: true, allow_rollup_hdrs: true }, 'deny_purge'],
    [{ allow_msg_counter: true, discard: 'new' }, 'allow_msg_counter'],
    [{ allow_msg_schedules: true, sources: [{ name: 'A' }] }, 'allow_msg_schedules'],
    [{ persist_mode: 'async', storage: 'memory' }, 'persist_mode'],
    [{ mirror: { name: 'A' }, first_seq: 5 }, 'first_seq'],
    [{ mirror_direct: true }, 'mirror_direct'],
    [{ republish: { src: 'a.>', dest: '' } }, 'republish'],
    [{ republish: { src: '>', dest: 's.copy' } }, 'republish'],
    [{ subject_transform: { src: '', dest: 'b' } }, 'subject_transform'],
    [{ sealed: true }, 'sealed'],
  ])('finds what NATS refuses in %o', (config, field) => {
    expect(fields(config)).toEqual([field])
  })

  it('refuses the changes NATS does not take, which only the JSON view can make', () => {
    const stored = stream({ deny_delete: true, retention: 'interest', storage: 'memory' })
    expect(fields({ retention: 'workqueue', deny_delete: false, storage: 'file' }, stored)).toEqual(['retention', 'storage', 'deny_delete'])
    expect(fields({ retention: 'limits', deny_delete: true, storage: 'memory', no_ack: true, num_replicas: 3, placement: { cluster: 'C' } }, stored)).toEqual([])
    expect(fields({ retention: 'limits' }, stream({ retention: 'workqueue' }))).toEqual(['retention'])
  })
})

describe('the JSON view of a stream', () => {
  const info = { created: 'x', config: { ...stream(), sealed: false, allow_rollup_hdrs: false, allow_atomic: true, consumer_limits: {}, max_msgs: -1 } }

  it('takes the configuration of nats stream info and the document around it', () => {
    expect(parseJsonConfig(JSON.stringify(info.config), streamConfigSchema).value).toEqual(info.config)
    expect(parseJsonConfig(JSON.stringify(info), streamConfigSchema).value).toEqual(info.config)
  })

  it('lets a locked field through while it says the same', () => {
    expect(parseJsonConfig('{"name": "S", "max_msgs": 5}', streamConfigSchema, { name: 'S' }).value).toEqual({ name: 'S', max_msgs: 5 })
    expect(parseJsonConfig('{"name": "T"}', streamConfigSchema, { name: 'S' }).error).toMatch(/"name" cannot be changed/)
  })

  it.each([
    ['{"name": "S", "max_consumers": -5}', /"max_consumers" must be from 1 to .*, or -1 for no limit/],
    ['{"name": "S", "max_msg_size": 0}', /"max_msg_size" must be from 1/],
    ['{"name": "S", "num_replicas": 6}', /"num_replicas" must be from 1 to 5/],
    ['{"name": "S", "max_age": "50ms"}', /"max_age" must be 100ms or more/],
    ['{"name": "S", "brand_new": 1}', /Unknown field "brand_new"/],
  ])('refuses %s', (text, message) => {
    expect(parseJsonConfig(text, streamConfigSchema).error).toMatch(message)
  })
})

describe('the words around a setting', () => {
  it.each([
    ['subjects overlap with ORDERS (orders.>)', 'subjects'],
    ['duplicates window can not be larger then max age', 'duplicate_window'],
    ['max age needs to be >= 100ms', 'max_age'],
    ['replicas > 1 not supported in non-clustered mode', 'num_replicas'],
    ['stream configuration for republish destination forms a cycle', 'republish'],
    ['stream mirror configuration can not be updated', 'mirror'],
    ['discard new per subject requires max msgs per subject > 0', 'discard_new_per_subject'],
    ['roll-ups require the purge permission', 'deny_purge'],
    ['something new', undefined],
  ])('finds the field of "%s"', (message, field) => {
    expect(refusedField(STREAM_FIELDS, message)).toBe(field)
  })

  it('shows a limit exactly', () => {
    expect(showSetting(STREAM_FIELDS.max_msgs, 1949)).toBe('1,949')
    expect(showSetting(STREAM_FIELDS.max_msgs, undefined)).toBe('Unlimited')
    expect(showSetting(STREAM_FIELDS.max_bytes, 1_048_000)).toBe('1023.44 KB (1,048,000 bytes)')
    expect(showSetting(STREAM_FIELDS.max_age, (36 * 3600 + 1) * S)).toBe('1d12h1s')
  })
})
