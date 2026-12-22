import { useLayoutEffect, useState, type RefObject } from 'react'

/** Reports whether the element is narrower than minWidth pixels; false until it has a size. */
export function useNarrowElement(ref: RefObject<HTMLElement>, minWidth: number): boolean {
  const [narrow, setNarrow] = useState(false)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const measure = (width: number) => setNarrow(width > 0 && width < minWidth)
    measure(el.getBoundingClientRect().width)
    const observer = new ResizeObserver((entries) => measure(entries[0].contentRect.width))
    observer.observe(el)
    return () => observer.disconnect()
  }, [ref, minWidth])
  return narrow
}
