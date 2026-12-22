import { useLayoutEffect } from 'react'

const SHORT_WINDOW_PX = 480

/**
 * Publishes the height the user can see as `--visible-height` on the document. An on-screen keyboard shrinks the visual
 * viewport only, so `dvh` still counts the part it covers. Below SHORT_WINDOW_PX the document carries `data-short`,
 * which the Tailwind variant `short:` reads.
 */
export function useVisibleHeight(): void {
  useLayoutEffect(() => {
    const root = document.documentElement
    const viewport = window.visualViewport
    const publish = () => {
      const height = viewport ? Math.round(viewport.height * viewport.scale) : window.innerHeight
      root.style.setProperty('--visible-height', `${height}px`)
      root.toggleAttribute('data-short', height <= SHORT_WINDOW_PX)
    }
    publish()
    const target: EventTarget = viewport ?? window
    target.addEventListener('resize', publish)
    return () => target.removeEventListener('resize', publish)
  }, [])
}
