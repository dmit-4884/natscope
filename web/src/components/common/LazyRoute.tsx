import { Suspense, type ReactNode } from 'react'
import { Spinner } from '@/components/ui'

/**
 * Suspense wrapper used by every code-split route in the router. Renders a
 * small spinner while the chunk loads. Lives in its own file so the router
 * config (`router.tsx`) only exports the `router` constant — keeps fast
 * refresh working in dev for the router file.
 */
export function LazyRoute({ children }: { children: ReactNode }) {
  return (
    <Suspense
      fallback={
        <div className="p-4 text-center reveal-after-delay">
          <div className="w-8 h-8 mx-auto mb-2 rounded-full bg-surface-tertiary flex items-center justify-center">
            <Spinner isDecorative size="sm" className="text-content-muted" />
          </div>
          <p className="text-sm text-content-muted">Loading...</p>
        </div>
      }
    >
      {children}
    </Suspense>
  )
}
