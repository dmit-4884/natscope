import { useState } from 'react'
import { Button, CloseIcon, QueryErrorState, SearchInput, Spinner, StaleNotice, UploadIcon } from '@/components/ui'
import type { ObjectInfo } from '@/types/management'
import { formatBytes, formatCount } from '@/utils/formatters'
import { plural } from '@/utils/plural'
import Tooltip from '../common/Tooltip'
import { WindowedRows } from '../common/WindowedRows'

const ROW_HEIGHT_PX = 57

interface ObjectFilesProps {
  /** Undefined until they are read. */
  objects: ObjectInfo[] | undefined
  error: unknown
  onRetry: () => void
  search: string
  /** Must keep its identity: SearchInput calls a new one at once. */
  onSearch: (search: string) => void
  selected: string
  onSelect: (name: string) => void
  /** Undefined where nothing can be uploaded for good. */
  onUpload?: () => void
  /** Why an upload has to wait. */
  uploadBlocked?: string
  /** Undefined where objects cannot be deleted. */
  onDelete?: (name: string) => void
}

export function ObjectFiles({ objects, error, onRetry, search, onSearch, selected, onSelect, onUpload, uploadBlocked, onDelete }: ObjectFilesProps) {
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null)
  const needle = search.trim().toLowerCase()
  const found = objects?.filter((object) => object.name.toLowerCase().includes(needle))

  const row = ({ name, size, chunks }: ObjectInfo) => (
    <div className={`pr-2 border-b hover:bg-surface-secondary flex items-start justify-between group ${selected === name ? 'bg-accent-light' : ''}`}>
      <button
        type="button"
        aria-current={selected === name ? 'true' : undefined}
        className="w-full text-left p-2 flex-1 min-w-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus rounded"
        onClick={() => onSelect(name)}
      >
        <span className="block text-sm truncate mb-1" title={name}>{name}</span>
        <span className="text-xs text-content-tertiary flex gap-2">
          <span>{formatBytes(size)}</span>
          <span>{plural(chunks, 'chunk')}</span>
        </span>
      </button>
      {onDelete && (
        <div className="shrink-0 py-2 opacity-0 group-hover:opacity-100 focus-within:opacity-100">
          <Tooltip content="Delete object">
            <button onClick={() => onDelete(name)} className="p-1 hover:text-status-error-text" aria-label={`Delete object ${name}`}>
              <CloseIcon className="w-3.5 h-3.5" />
            </button>
          </Tooltip>
        </div>
      )}
    </div>
  )

  return (
    <>
      <div className="p-3 border-b">
        <div className="flex gap-2 mb-2">
          <SearchInput placeholder="Search objects..." value={search} onChange={onSearch} debounce={0} size="sm" className="flex-1" />
          {onUpload && (
            <Tooltip content={uploadBlocked ?? 'Upload file'}>
              <Button size="sm" onClick={onUpload} disabled={!!uploadBlocked} aria-label="Upload file">
                <UploadIcon className="w-4 h-4" />
              </Button>
            </Tooltip>
          )}
        </div>
        <div className="min-h-4 text-xs text-content-tertiary">{found && plural(found.length, 'object', undefined, formatCount)}</div>
      </div>

      <div ref={setScroller} className="flex-1 overflow-auto">
        {found ? (
          <>
            <StaleNotice error={error} className="m-3" />
            <WindowedRows count={found.length} scroller={scroller} rowHeight={ROW_HEIGHT_PX} renderRow={(index) => row(found[index])} />
            {found.length === 0 && (
              <p className="p-4 text-center text-sm text-content-tertiary">{needle ? 'No objects match your search' : 'No objects in this store'}</p>
            )}
          </>
        ) : error ? (
          <QueryErrorState error={error} onRetry={onRetry} />
        ) : (
          <div className="flex items-center justify-center p-4">
            <Spinner size="sm" />
          </div>
        )}
      </div>
    </>
  )
}
