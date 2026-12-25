import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'

/** Calls close when the mouse is pressed outside of every element while isOpen, as a menu wants it. */
export function useClickOutside(isOpen: boolean, close: () => void, ...elements: RefObject<HTMLElement | null>[]): void {
  const latest = useRef({ close, elements })
  useLayoutEffect(() => {
    latest.current = { close, elements }
  })

  useEffect(() => {
    if (!isOpen) return
    const onMouseDown = (event: MouseEvent) => {
      const isInside = latest.current.elements.some((element) => element.current?.contains(event.target as Node))
      if (!isInside) latest.current.close()
    }
    document.addEventListener('mousedown', onMouseDown)
    return () => document.removeEventListener('mousedown', onMouseDown)
  }, [isOpen])
}
