import type { ReactNode } from 'react'

export const MAIN_CONTENT_ID = 'main-content'

/** The one main landmark of a page and the target of the skip link. */
export function MainContent({ className = '', children }: { className?: string; children: ReactNode }) {
  return (
    <main id={MAIN_CONTENT_ID} tabIndex={-1} className={`flex flex-1 min-w-0 min-h-0 focus:outline-none focus-visible:shadow-none ${className}`}>
      {children}
    </main>
  )
}
