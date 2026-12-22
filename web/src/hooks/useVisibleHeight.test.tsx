import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@/test/utils'
import { useVisibleHeight } from './useVisibleHeight'

describe('useVisibleHeight', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('follows the height an on-screen keyboard leaves free and marks a short window', () => {
    const viewport = Object.assign(new EventTarget(), { height: 667, scale: 1 })
    vi.stubGlobal('visualViewport', viewport)
    const root = document.documentElement
    renderHook(() => useVisibleHeight())
    expect(root.style.getPropertyValue('--visible-height')).toBe('667px')
    expect(root).not.toHaveAttribute('data-short')

    act(() => {
      viewport.height = 320
      viewport.dispatchEvent(new Event('resize'))
    })
    expect(root.style.getPropertyValue('--visible-height')).toBe('320px')
    expect(root).toHaveAttribute('data-short')
  })
})
