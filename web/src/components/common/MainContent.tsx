import type { ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import { ErrorBoundary } from './ErrorBoundary'

export const MAIN_CONTENT_ID = 'main-content'

/** The one main landmark of a page and the target of the skip link. An error of the page stays inside. */
export function MainContent({ className = '', children }: { className?: string; children: ReactNode }) {
  const { pathname } = useLocation()
  return (
    <main id={MAIN_CONTENT_ID} tabIndex={-1} className={`flex flex-1 min-w-0 min-h-0 focus:outline-none ${className}`}>
      <ErrorBoundary resetKey={pathname}>{children}</ErrorBoundary>
    </main>
  )
}
