import type { CSSProperties, ReactNode } from 'react'

interface Props {
  widthPct: number
  children: ReactNode
}

/** Details beside the list on wide screens; on narrower ones it covers the list, so the parent must be positioned. */
export function DetailsPane({ widthPct, children }: Props) {
  return (
    <aside
      className="absolute inset-0 z-20 flex flex-col overflow-hidden bg-surface-secondary lg:static lg:z-auto lg:w-[var(--details-width)]"
      style={{ '--details-width': `${widthPct}%` } as CSSProperties}
      aria-label="Details panel"
    >
      {children}
    </aside>
  )
}
