import { beforeEach, describe, expect, it } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { dropConnectionDrafts } from './draftStore'
import { EMPTY_PUBLISH_OPTIONS, hasPublishDraft, loadPublishDraft, usePublishDraft } from './publishDraft'

const scope = { connectionId: 'c1', streamName: 'ORDERS' }
const draft = () => renderHook(() => usePublishDraft(scope)).result.current

describe('publish draft', () => {
  beforeEach(() => dropConnectionDrafts('c1'))

  it('keeps a message per subject pattern', () => {
    const { result } = renderHook(() => usePublishDraft(scope))
    act(() => {
      result.current.setPattern('orders.*')
      result.current.setMessage({ messageJson: '{"a":1}', wildcards: ['eu'], encoding: 'json' })
      result.current.setPattern('orders.new')
    })
    expect(result.current.message.messageJson).toBe('{}')

    act(() => result.current.setPattern('orders.*'))
    expect(result.current.message).toMatchObject({ messageJson: '{"a":1}', wildcards: ['eu'], encoding: 'json' })
  })

  it('leaves nothing of the previous message behind when another one is loaded', () => {
    loadPublishDraft(scope, 'orders.new', { messageJson: '1', options: { ...EMPTY_PUBLISH_OPTIONS, ttl: '5m' }, encoding: 'json' })
    loadPublishDraft(scope, 'orders.new', { messageJson: '2' })

    expect(draft().pattern).toBe('orders.new')
    expect(draft().message).toEqual({
      messageJson: '2', wildcards: [], headers: [], encoding: 'auto', options: EMPTY_PUBLISH_OPTIONS,
    })
  })

  it.each(['constructor', 'toString', '__proto__'])('treats the subject %s as any other', (pattern) => {
    loadPublishDraft(scope, pattern, { messageJson: '{"id":1}' })
    expect(draft().message.messageJson).toBe('{"id":1}')
  })

  it('counts as a draft once something was typed', () => {
    const { result } = renderHook(() => usePublishDraft(scope))
    act(() => result.current.setPattern('orders.new'))
    expect(hasPublishDraft(scope)).toBe(false)
    act(() => result.current.setMessage({ messageJson: 'x' }))
    expect(hasPublishDraft(scope)).toBe(true)
  })
})
