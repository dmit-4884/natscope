import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NoAnswerError } from './noAnswer'
import { NatscopeLink } from './natscopeLink'

describe('NatscopeLink', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('takes a single lost call for no outage, and still says that natscope answers', async () => {
    const link = new NatscopeLink(async () => null)
    const changed = vi.fn()
    const back = vi.fn()
    link.subscribe(changed)
    link.onBack(back)

    link.noAnswer()
    await vi.advanceTimersByTimeAsync(0)

    expect(changed).not.toHaveBeenCalled()
    expect(back).toHaveBeenCalledTimes(1)
  })

  it('asks every two seconds until natscope is back, once for all the calls that failed', async () => {
    let answers = false
    const probe = vi.fn(async () => (answers ? null : new NoAnswerError('unreachable')))
    const link = new NatscopeLink(probe)
    const back = vi.fn()
    link.onBack(back)

    link.noAnswer()
    link.noAnswer()
    await vi.advanceTimersByTimeAsync(4_100)
    expect(link.getFailure()?.kind).toBe('unreachable')
    expect(probe).toHaveBeenCalledTimes(3)
    expect(back).not.toHaveBeenCalled()

    answers = true
    await vi.advanceTimersByTimeAsync(2_000)
    expect(link.getFailure()).toBeNull()
    expect(back).toHaveBeenCalledTimes(1)
  })
})
