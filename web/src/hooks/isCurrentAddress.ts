import type { Location } from 'react-router-dom'

/**
 * Whether the browser is still at the address a page was drawn for. A quick Back goes ahead of the drawing, and a page that
 * then tidies up its address would do it to the one before.
 */
export function isCurrentAddress(location: Location): boolean {
  const { key } = (window.history.state ?? {}) as { key?: string }
  return key === undefined || key === location.key
}
