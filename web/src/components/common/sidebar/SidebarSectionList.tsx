import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { getErrorMessage } from '@/api/errors'
import ErrorAlert from '@/components/ui/ErrorAlert'
import { EmptyState, PlusIcon, RefreshIcon, SkeletonRows } from '@/components/ui'
import { useConnectionPolicy, useSidebarLayoutPending, type SidebarSection } from '@/contexts/connection'
import { SidebarResourceList } from './SidebarResourceList'

interface SidebarSectionListProps {
  connectionId: string
  section: SidebarSection
  /** The query behind names; names are undefined until it has an answer. */
  query: { isLoading: boolean; isFetching: boolean; error: Error | null; refetch: () => unknown }
  names: string[] | undefined
  selectedName: string | undefined
  hrefFor: (name: string) => string
  createHref: string
  /** One of the resources in the counts and hints of the list, such as "KV bucket". */
  noun: string
  /** One of them in the messages around the list, such as "KV store". */
  storeNoun: string
  icon: ReactNode
  description: string
  /** The link above the list; without it only an empty list offers to create one. */
  createTitle?: string
  renderBadge?: (name: string) => ReactNode
}

/** The names of one section of the sidebar, or why there are none. */
export function SidebarSectionList({
  connectionId, section, query, names, selectedName, hrefFor, createHref, noun, storeNoun, icon, description, createTitle, renderBadge,
}: SidebarSectionListProps) {
  const { readOnly } = useConnectionPolicy()
  const layoutPending = useSidebarLayoutPending(connectionId)
  const { isLoading, isFetching, error, refetch } = query

  if (isLoading || layoutPending) return <SkeletonRows count={1} rowClassName="h-9" className="p-2" />
  if (error && !names) {
    return <ErrorAlert className="m-4" message={`Failed to load ${storeNoun}s: ${getErrorMessage(error)}`} onRetry={() => refetch()} />
  }
  if (!names || names.length === 0) {
    return (
      <EmptyState
        size="sm"
        icon={icon}
        title={`No ${storeNoun}s`}
        description={description}
        action={
          <div className="flex items-center justify-center gap-3">
            <button
              onClick={() => refetch()}
              disabled={isFetching}
              className="inline-flex items-center gap-1.5 text-sm text-content-tertiary hover:text-gray-700"
            >
              <RefreshIcon className={`w-4 h-4 ${isFetching ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            {!readOnly && (
              <Link to={createHref} className="inline-flex items-center gap-1.5 text-sm text-accent hover:text-accent-text">
                <PlusIcon className="w-4 h-4" />
                Create {storeNoun}
              </Link>
            )}
          </div>
        }
      />
    )
  }

  return (
    <div>
      {createTitle && !readOnly && (
        <Link
          to={createHref}
          className="px-3 py-2.5 flex items-center gap-2 border-b border-border bg-surface-secondary hover:bg-surface-tertiary transition-colors"
        >
          <span className="text-content-muted">
            <PlusIcon className="w-4 h-4" />
          </span>
          <span className="text-xs font-semibold uppercase tracking-wide text-content-secondary whitespace-nowrap truncate">{createTitle}</span>
        </Link>
      )}
      <SidebarResourceList
        connectionId={connectionId}
        section={section}
        names={names}
        selectedName={selectedName}
        hrefFor={hrefFor}
        noun={noun}
        isRefreshing={isFetching}
        onRefresh={() => refetch()}
        renderBadge={renderBadge}
      />
    </div>
  )
}
