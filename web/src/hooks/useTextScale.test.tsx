import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@/test/utils'

describe('useTextScale', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    document.documentElement.style.fontSize = ''
  })

  it('follows the font size of the page', async () => {
    let notify = () => {}
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: () => void) {
        notify = callback
      }
      observe() {}
    })
    vi.resetModules()
    const { useTextScale } = await import('./useTextScale')
    document.documentElement.style.fontSize = '16px'
    const { result } = renderHook(() => useTextScale())
    expect(result.current).toBe(1)
    act(() => {
      document.documentElement.style.fontSize = '24px'
      notify()
    })
    expect(result.current).toBe(1.5)
  })
})
