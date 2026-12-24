import { useMemo, useState } from 'react'
import { Link, useOutletContext, useSearchParams } from 'react-router-dom'
import { useBookmarks, type Bookmark } from '@/contexts/bookmarks'
import { useConnectionPaths } from '@/contexts/connection'
import { useStreams } from '@/contexts/streams'
import { Dropdown, EmptyState, QueryErrorState, SearchInput, SkeletonRows, StaleNotice, StarIcon, TrashIcon } from '@/components/ui'
import Tooltip from '@/components/common/Tooltip'
import { formatDateTime } from '@/utils/formatters'
import { plural } from '@/utils/plural'
import type { ConnectionOutletContext } from '../common/ConnectedLayout'
import { messageLink } from '../streams/messageLink'
import { BookmarkNote } from './BookmarkNote'
import { findBookmarks, lostReason } from './bookmarkPlace'
import { useBookmarkToggle } from './useBookmarkToggle'

const ALL = ''

function BookmarkRow({ connectionId, bookmark, lost, onDelete }: { connectionId: string; bookmark: Bookmark; lost: string | null; onDelete: () => void }) {
  const paths = useConnectionPaths()
  const { streamName, sequence, messageTime, subject } = bookmark
  const link = messageLink({ sequence, timestamp: messageTime }) ?? undefined
  const title = (
    <>
      <span className="font-mono">{streamName}</span> <span className="font-mono">#{sequence}</span>
    </>
  )
  return (
    <li className="flex items-start gap-3 border-b border-border px-4 py-3 sm:px-6" data-testid="bookmark">
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
          {lost ? (
            <span className="text-sm text-content-tertiary line-through">{title}</span>
          ) : (
            <Link to={paths.stream(streamName, 'messages', { msg: link })} className="text-sm font-medium text-accent hover:text-accent-text">
              {title}
            </Link>
          )}
          <span className="min-w-0 break-all font-mono text-xs text-content-secondary">{subject}</span>
          <span className="whitespace-nowrap text-xs text-content-tertiary">{formatDateTime(messageTime)}</span>
          {lost && <span className="text-xs text-status-warning-text">{lost}</span>}
        </div>
        <BookmarkNote connectionId={connectionId} bookmark={bookmark} />
      </div>
      <Tooltip content="Delete the bookmark; the message stays">
        <button
          type="button"
          onClick={onDelete}
          aria-label={`Delete the bookmark of ${streamName} #${sequence}`}
          className="rounded p-1.5 text-content-muted transition-colors hover:bg-status-error-bg hover:text-status-error-text"
        >
          <TrashIcon className="h-4 w-4" />
        </button>
      </Tooltip>
    </li>
  )
}

export default function BookmarksPage() {
  const { connectionId } = useOutletContext<ConnectionOutletContext>()
  const [params, setParams] = useSearchParams()
  const stream = params.get('stream')
  const [query, setQuery] = useState('')
  const { data: bookmarks, error, isLoading, refetch } = useBookmarks(connectionId)
  const { data: streams } = useStreams(connectionId)
  const { toggle, confirm } = useBookmarkToggle(connectionId, stream ?? '')

  const streamNames = useMemo(() => [...new Set([...(bookmarks ?? []).map((b) => b.streamName), ...(stream ? [stream] : [])])].sort(), [bookmarks, stream])
  const shown = useMemo(() => findBookmarks(bookmarks ?? [], query, stream), [bookmarks, query, stream])

  const body = () => {
    if (isLoading) return <SkeletonRows count={4} rowClassName="h-12" className="p-6" />
    if (!bookmarks) return <QueryErrorState error={error} onRetry={() => void refetch()} />
    if (bookmarks.length === 0) {
      return (
        <div className="flex flex-1 items-center justify-center">
          <EmptyState
            size="lg"
            icon={<StarIcon className="h-full w-full" />}
            title="No bookmarks yet"
            description="Press the star of a message, or B on its row, to find it here again. A note says why you marked it."
          />
        </div>
      )
    }
    return (
      <>
        <div className="flex flex-wrap items-center gap-3 px-4 py-3 sm:px-6">
          <div className="w-80 max-w-full">
            <SearchInput value={query} onChange={setQuery} placeholder="Find by note, subject, stream or number" size="sm" clearable />
          </div>
          <Dropdown
            size="sm"
            label="Stream"
            value={stream ?? ALL}
            onChange={(name) => setParams(name === ALL ? {} : { stream: name }, { replace: true })}
            options={[{ value: ALL, label: 'All streams' }, ...streamNames.map((name) => ({ value: name, label: name }))]}
          />
        </div>
        <div className="min-h-0 flex-1 overflow-auto border-t border-border">
          {shown.length > 0 ? (
            <ul>
              {shown.map((bookmark) => (
                <BookmarkRow
                  key={bookmark.id}
                  connectionId={connectionId}
                  bookmark={bookmark}
                  lost={lostReason(bookmark, streams?.streams)}
                  onDelete={() => toggle({ sequence: bookmark.sequence, timestamp: bookmark.messageTime }, bookmark)}
                />
              ))}
            </ul>
          ) : (
            <p className="px-6 py-4 text-sm text-content-tertiary">
              {query.trim() ? 'No bookmark matches the search.' : 'No message of this stream has a bookmark.'}
            </p>
          )}
        </div>
      </>
    )
  }

  return (
    <div className="flex flex-1 flex-col overflow-hidden bg-surface-primary">
      <div className="border-b border-border px-4 py-3 sm:px-6 sm:pt-4">
        <h1 className="text-lg font-semibold text-content-primary">Bookmarks</h1>
        <p className="mt-0.5 text-sm text-content-tertiary">
          {bookmarks && bookmarks.length > 0 ? `${plural(bookmarks.length, 'message')} marked on this connection.` : 'Messages marked to find them again.'}
        </p>
      </div>
      {bookmarks && <StaleNotice error={error} className="mx-4 mt-3" />}
      {body()}
      {confirm}
    </div>
  )
}
