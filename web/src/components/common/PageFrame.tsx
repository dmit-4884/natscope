import type { HTMLAttributes, ReactNode } from 'react'
import { cn } from '@/utils/cn'

interface PageFrameProps {
  header: ReactNode
  footer?: ReactNode
  /** Attributes of the scrolling body, such as the tab panel role. */
  bodyProps?: HTMLAttributes<HTMLDivElement>
  className?: string
  children: ReactNode
}

/**
 * A page with a fixed header, a scrolling body and an optional fixed footer. In a short window, such as a phone with its
 * keyboard open, the whole page scrolls and only the footer stays, so the fields get the room.
 */
export function PageFrame({ header, footer, bodyProps, className, children }: PageFrameProps) {
  return (
    <div className={cn('flex-1 min-w-0 flex flex-col overflow-hidden short:block short:overflow-y-auto', className)}>
      <div className="shrink-0">{header}</div>
      <div {...bodyProps} className={cn('flex-1 min-h-0 overflow-auto short:overflow-visible', bodyProps?.className)}>
        {children}
      </div>
      {footer && (
        <div className="shrink-0 border-t border-border bg-surface-secondary px-6 py-4 short:sticky short:bottom-0 short:z-10 short:px-4 short:py-2">
          {footer}
        </div>
      )}
    </div>
  )
}
