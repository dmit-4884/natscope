import type { MouseEvent } from 'react'

export function isPlainClick(event: MouseEvent): boolean {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey
}

/** What a click presses: a button, a menu item, a download link or the backdrop of a dialog. */
const PRESSED = 'button, [role="menuitem"], a[download], [data-backdrop]'
/** Marks a button people press many times in a row, such as a zoom or "Add row". */
const REPEATABLE = '[data-repeatable]'

/**
 * Lets a double click press once, wherever it lands. Its second half would run the action again, hit the neighbor of a row
 * that is gone by then, or close the dialog the first half opened.
 */
export function pressOncePerDoubleClick(): () => void {
  const swallow = (event: globalThis.MouseEvent) => {
    if (event.detail < 2 || !(event.target instanceof Element)) return
    if (!event.target.closest(PRESSED) || event.target.closest(REPEATABLE)) return
    event.preventDefault()
    event.stopImmediatePropagation()
  }
  window.addEventListener('click', swallow, true)
  return () => window.removeEventListener('click', swallow, true)
}
