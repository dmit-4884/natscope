/** How a script scrolls: at once for people who asked for less motion. The style sheet has no say in it. */
export function scrollBehavior(): ScrollBehavior {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
}
