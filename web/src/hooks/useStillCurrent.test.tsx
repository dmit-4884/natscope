import { describe, it, expect } from 'vitest'
import { renderHook } from '@/test/utils'
import { useStillCurrent } from './useStillCurrent'

describe('useStillCurrent', () => {
  it('tells whether the values changed since the work started', () => {
    const { result, rerender, unmount } = renderHook(({ values }) => useStillCurrent(values), {
      initialProps: { values: ['orders.a', '{}'] },
    })
    const isCurrent = result.current()

    rerender({ values: ['orders.a', '{}'] })
    expect(isCurrent()).toBe(true)

    rerender({ values: ['orders.b', '{}'] })
    expect(isCurrent()).toBe(false)

    const afterChange = result.current()
    expect(afterChange()).toBe(true)
    unmount()
    expect(afterChange()).toBe(false)
  })
})
