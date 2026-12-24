import { Button, WarningIcon } from '@/components/ui'

/** What the browsers say about a part of the interface that did not load. */
const MISSING_PART = /dynamically imported module|importing a module script failed|unable to preload/i

interface ErrorPageProps {
  error: unknown
  /** Shows the failed part again. */
  onRetry?: () => void
}

/** Stands in place of a page that failed. */
export function ErrorPage({ error, onRetry }: ErrorPageProps) {
  const message = error instanceof Error ? error.message : String(error)
  const isMissingPart = MISSING_PART.test(message)
  return (
    <div role="alert" className="flex-1 min-w-0 flex items-center justify-center p-6 overflow-auto">
      <div className="max-w-md w-full text-center">
        <WarningIcon className="w-10 h-10 mx-auto mb-3 text-status-error-text" />
        <h1 className="text-lg font-semibold text-content-primary mb-2">
          {isMissingPart ? 'This page did not load' : 'This page stopped working'}
        </h1>
        <p className="text-sm text-content-secondary mb-4">
          {isMissingPart
            ? 'Natscope was updated since this tab was opened, or it does not answer. Reload the page to get the new version; your drafts are kept.'
            : 'Reload the page, or open another one. Your drafts are kept.'}
        </p>
        {!isMissingPart && (
          <pre className="mb-4 p-3 text-left text-xs font-mono bg-surface-tertiary rounded overflow-auto max-h-32 whitespace-pre-wrap">{message}</pre>
        )}
        <div className="flex justify-center gap-3">
          {/* Chrome remembers for the life of the page that a part did not load. */}
          {onRetry && !isMissingPart && (
            <Button variant="secondary" onClick={onRetry}>
              Try again
            </Button>
          )}
          <Button onClick={() => window.location.reload()}>Reload page</Button>
        </div>
      </div>
    </div>
  )
}
