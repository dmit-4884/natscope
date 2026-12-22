import { describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@/test/utils'
import { useSubmit } from './useSubmit'

describe('useSubmit', () => {
  it('runs one submission at a time and accepts the next once it settles', async () => {
    const settle: (() => void)[] = []
    const action = vi.fn(() => new Promise<void>((resolve) => settle.push(resolve)))
    const { result } = renderHook(() => useSubmit(action))

    act(() => {
      result.current.submit({ detail: 1 })
      result.current.submit({ detail: 1 })
    })
    expect(action).toHaveBeenCalledTimes(1)
    expect(result.current.isSubmitting).toBe(true)

    await act(async () => settle[0]())
    act(() => result.current.submit({ detail: 1 }))
    expect(action).toHaveBeenCalledTimes(2)
  })

  it('takes the second click of a double click and the repeats of a held key as the same gesture', () => {
    const action = vi.fn()
    const { result } = renderHook(() => useSubmit(action))

    act(() => {
      result.current.submit({ detail: 1 })
      result.current.submit({ detail: 2 })
      result.current.submit({ repeat: true })
    })

    expect(action).toHaveBeenCalledTimes(1)
  })
})
