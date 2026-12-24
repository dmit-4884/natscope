import { useSyncExternalStore } from 'react'

/** The font size of the page the pixel sizes in the code are meant for. */
const BASE_PX = 16

let probe: HTMLElement | null = null
const listeners = new Set<() => void>()

/** An element 1rem wide tells of a font size changed in the settings of the browser, which has no event of its own. */
function watch(): void {
  if (probe || typeof ResizeObserver === 'undefined') return
  probe = document.createElement('div')
  probe.ariaHidden = 'true'
  probe.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none;width:1rem;height:0'
  document.body.append(probe)
  new ResizeObserver(() => listeners.forEach((listener) => listener())).observe(probe)
}

function subscribe(listener: () => void) {
  watch()
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

const scale = () => parseFloat(getComputedStyle(document.documentElement).fontSize) / BASE_PX || 1

/** How much larger than usual the user reads: 1.5 for a font size of 24. Sizes a list has to know in pixels grow by it. */
export function useTextScale(): number {
  return useSyncExternalStore(subscribe, scale)
}
