import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Badge, EmptyState, PlusIcon, QueryErrorState, SkeletonRows, StaleNotice } from '@/components/ui'
import { useConnectionPolicy } from '@/contexts/connection'
import { plural } from '@/utils/plural'

interface Bucket {
  bucket: string
  storage: string
  sealed?: boolean
  description?: string
}

interface BucketOverviewProps<B extends Bucket> {
  title: string
  /** Such as "KV bucket". */
  noun: string
  query: { data?: B[]; isLoading: boolean; isLoadingError: boolean; error: Error | null; refetch: () => unknown }
  createHref: string
  hrefFor: (bucket: string) => string
  icon: ReactNode
  emptyDescription: string
  /** What the bucket holds, in one line. */
  contentsOf: (bucket: B) => string
}

/** Every bucket of KV or Object Store as a card. */
export function BucketOverview<B extends Bucket>({
  title, noun, query, createHref, hrefFor, icon, emptyDescription, contentsOf,
}: BucketOverviewProps<B>) {
  const { readOnly } = useConnectionPolicy()
  const { data: buckets = [], isLoading, error, isLoadingError, refetch } = query

  return (
    <div className="flex-1 flex flex-col overflow-hidden bg-surface-primary">
      <div className="px-6 pt-5 pb-4 border-b border-border flex items-center justify-between">
        <div>
          <h1 className="text-lg font-semibold text-content-primary">{title}</h1>
          <p className="text-sm text-content-tertiary mt-0.5">
            {isLoading ? '\u00a0' : plural(buckets.length, 'bucket')}
          </p>
        </div>
        {!readOnly && (
          <Link
            to={createHref}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium text-content-inverse bg-accent hover:bg-accent-hover rounded-lg transition-colors"
          >
            <PlusIcon className="w-4 h-4" />
            New {noun}
          </Link>
        )}
      </div>

      <div className="flex-1 overflow-auto p-6">
        {!isLoadingError && <StaleNotice error={error} className="mb-3" />}
        {isLoading ? (
          <SkeletonRows count={5} rowClassName="h-16" />
        ) : isLoadingError ? (
          <QueryErrorState error={error} onRetry={() => refetch()} />
        ) : buckets.length === 0 ? (
          <EmptyState
            icon={icon}
            title={`No ${noun}s`}
            description={emptyDescription}
            action={
              !readOnly && (
                <Link to={createHref} className="inline-flex items-center gap-1.5 text-sm text-accent hover:text-accent-text">
                  <PlusIcon className="w-4 h-4" />
                  Create {noun}
                </Link>
              )
            }
          />
        ) : (
          <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {buckets.map((b) => (
              <li key={b.bucket}>
                <Link
                  to={hrefFor(b.bucket)}
                  className="block border border-border rounded-lg p-4 hover:border-border-strong hover:shadow-card transition-all"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-sm text-content-primary truncate font-mono" title={b.bucket}>{b.bucket}</span>
                    <span className="flex items-center gap-1">
                      {b.sealed && <Badge variant="warning" size="sm">sealed</Badge>}
                      <Badge variant="default" size="sm">{b.storage}</Badge>
                    </span>
                  </div>
                  <p className="text-xs text-content-tertiary mt-2">{contentsOf(b)}</p>
                  {b.description && (
                    <p className="text-xs text-content-muted mt-1 truncate">{b.description}</p>
                  )}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
