import { describe, expect, it } from 'vitest'
import type { StreamConfig, StreamInfo } from '@/types/nats'
import { streamWarnings } from './streamWarnings'

const stream = (config: Partial<StreamConfig>, messages: number, bytes: number, consumers = 1): StreamInfo => ({
  name: 'S', subjects: ['s'], messages, bytes, consumer_count: consumers, created: 0,
  config: { name: 'S', ...config },
  state: { messages, bytes, first_seq: 1, last_seq: messages, first_ts: 0, last_ts: 0 },
})

describe('streamWarnings', () => {
  it('says that a full stream refuses new messages', () => {
    expect(streamWarnings(stream({ discard: 'new', max_msgs: 3 }, 3, 90))).toEqual([expect.stringMatching(/full \(3 of 3 messages\) and refuses/)])
    expect(streamWarnings(stream({ discard: 'new', max_bytes: 200 }, 3, 180))).toEqual([expect.stringMatching(/full \(180 B of 200 B\)/)])
  })

  it('is silent while there is room, and for a stream that drops its oldest messages', () => {
    expect(streamWarnings(stream({ discard: 'new', max_msgs: 3 }, 2, 60))).toEqual([])
    expect(streamWarnings(stream({ discard: 'old', max_msgs: 3 }, 3, 90))).toEqual([])
  })

  it('says why an interest stream without consumers keeps nothing', () => {
    expect(streamWarnings(stream({ retention: 'interest' }, 0, 0, 0))).toEqual([expect.stringMatching(/no consumers.*dropped at once/)])
    expect(streamWarnings(stream({ retention: 'interest' }, 0, 0, 1))).toEqual([])
  })
})
