import { describe, expect, it } from 'vitest'
import type { FeedGap } from '@/contexts/live'
import { gapText } from './gapText'

const gap = (change: Partial<FeedGap>): FeedGap => ({ id: 'g', gap: 'rate', count: 0, ...change })

describe('gapText', () => {
  it('says how many messages are missing, which ones and why', () => {
    expect(gapText(gap({ count: 1200, fromSequence: 101, toSequence: 1300 })).text).toBe('1,200 messages #101 to #1300 skipped: over the display rate')
    expect(gapText(gap({ gap: 'removed', count: 1, fromSequence: 7, toSequence: 7 })).text).toBe(
      '1 message #7 no longer in the stream: taken by a consumer, deleted or expired',
    )
    expect(gapText(gap({ gap: 'overflow', count: 3 })).text).toBe('3 messages lost: they came faster than natscope could pass them on')
  })

  it('does not make up a number nobody knows', () => {
    expect(gapText(gap({ gap: 'removed', fromSequence: 5, toSequence: 9 })).text).toBe(
      'Some messages of #5 to #9 may be no longer in the stream: taken by a consumer, deleted or expired',
    )
    const since = new Date(2026, 11, 24, 17, 58, 59, 47).getTime()
    expect(gapText(gap({ gap: 'hidden', since, until: since + 15_686 })).text).toBe(
      'Messages may be missing from 17:58:59.047 to 17:59:14.733: this tab was in the background',
    )
  })

  it('points to History only for messages the stream still has', () => {
    expect(gapText(gap({ count: 1, fromSequence: 1, toSequence: 1 })).hint).toContain('History')
    expect(gapText(gap({ count: 1 })).hint).toContain('keeps no copy')
    expect(gapText(gap({ gap: 'removed', count: 1, fromSequence: 1, toSequence: 1 })).hint).toBeUndefined()
  })
})
