import { useEffect, useMemo, useRef, useState } from 'react'
import { getErrorMessage } from '@/api/errors'
import { Badge, Button, CloseIcon, EraserIcon, PlusIcon, SearchInput, Spinner, StaleNotice, Tabs, tabPanelProps, Toggle } from '@/components/ui'
import ErrorAlert from '@/components/ui/ErrorAlert'
import { isGap, matchesKeySearch, parseKeySearch, useKVKeys, useKVWatch } from '@/contexts/kv'
import type { KVKey, KVKeyList } from '@/types/management'
import { formatCount } from '@/utils/formatters'
import { plural } from '@/utils/plural'
import Tooltip from '../common/Tooltip'
import { WindowedRows, type WindowedRowsHandle } from '../common/WindowedRows'
import { KeyChanges } from './KeyChanges'
import { LiveUpdates } from './LiveUpdates'
import type { Removal } from './useKeyRemoval'

const FIRST_KEYS = 1_000
/** The server lists no more. */
const MOST_KEYS = 100_000
const ROW_HEIGHT_PX = 37

function countText({ keys, total }: KVKeyList): string {
  return keys.length < total ? `${formatCount(keys.length)} of ${plural(total, 'key', undefined, formatCount)}` : plural(total, 'key', undefined, formatCount)
}

interface KeyListProps {
  connectionId: string
  bucket: string
  search: string
  /** Must keep its identity, as SearchInput waits for the user to stop typing. */
  onSearch: (search: string) => void
  /** Whether keys that are gone are listed too. */
  showsDeleted: boolean
  onShowDeleted: (shows: boolean) => void
  selected: string
  onSelect: (name: string) => void
  /** The keys with an edit that is not saved. */
  edited: { has: (name: string) => boolean }
  readOnly: boolean
  onNew: () => void
  onRemove: (removal: Removal, name: string) => void
}

/** The keys of a bucket by name, with the search and the live updates. */
export function KeyList(props: KeyListProps) {
  const { connectionId, bucket, search, showsDeleted, selected, readOnly } = props
  const parsed = useMemo(() => parseKeySearch(search), [search])
  const [isLive, setIsLive] = useState(false)
  const [view, setView] = useState<'keys' | 'changes'>('keys')
  const watch = useKVWatch(connectionId, bucket, parsed?.filter ?? '', isLive)
  const changes = parsed ? watch.changes.filter((change) => isGap(change) || matchesKeySearch(change.key, parsed)) : []

  // A list grows by being read again in one piece, twice as long each time, so it always shows one state of the bucket.
  const listed = `${showsDeleted} ${search}`
  const [growth, setGrowth] = useState({ listed, limit: FIRST_KEYS })
  const limit = growth.listed === listed ? growth.limit : FIRST_KEYS
  const query = useMemo(() => parsed && { ...parsed, deleted: showsDeleted, limit }, [parsed, showsDeleted, limit])
  const { data, error, refetch, isPlaceholderData } = useKVKeys(connectionId, bucket, query)
  const list = parsed ? data : undefined

  const [scroller, setScroller] = useState<HTMLDivElement | null>(null)
  const rows = useRef<WindowedRowsHandle>(null)
  const hasShownSelected = useRef(false)
  useEffect(() => {
    // Once: a key opened from an address may be far down the list.
    if (!list || !scroller || hasShownSelected.current) return
    hasShownSelected.current = true
    const at = list.keys.findIndex((key) => key.name === selected)
    if (at >= 0) rows.current?.scrollToRow(at)
  }, [list, scroller, selected])

  const keysView = () => {
    if (!parsed) return null
    if (!list) {
      return error ? (
        <ErrorAlert className="m-3" message={getErrorMessage(error)} onRetry={refetch} />
      ) : (
        <div className="flex items-center justify-center p-4">
          <Spinner size="sm" />
        </div>
      )
    }
    const isCut = list.keys.length < list.total
    return (
      <>
        <StaleNotice error={error} className="m-3" />
        <WindowedRows
          count={list.keys.length}
          scroller={scroller}
          rowHeight={ROW_HEIGHT_PX}
          handle={rows}
          renderRow={(index) => <KeyRow {...props} item={list.keys[index]} />}
        />
        {list.keys.length === 0 && (
          <p className="p-4 text-center text-sm text-content-tertiary">{search.trim() ? 'No keys match your search' : 'No keys in this bucket'}</p>
        )}
        {isCut && limit < MOST_KEYS && (
          <div className="p-3 text-center">
            <Button
              size="sm"
              variant="secondary"
              data-repeatable
              loading={isPlaceholderData}
              onClick={() => setGrowth({ listed, limit: Math.min(limit * 2, MOST_KEYS) })}
            >
              Load more keys
            </Button>
          </div>
        )}
        {isCut && limit >= MOST_KEYS && (
          <p className="p-3 text-center text-xs text-content-tertiary">The list ends at {formatCount(MOST_KEYS)} keys. Search for the others.</p>
        )}
      </>
    )
  }

  return (
    <>
      <div className="space-y-2 p-3 border-b">
        <SearchInput
          placeholder="Part of a name, or orders.>"
          label="Search keys"
          value={search}
          onChange={props.onSearch}
          debounce={200}
          loading={isPlaceholderData}
          size="sm"
        />
        <div className="flex min-h-7 items-center justify-between">
          <span className="text-xs text-content-tertiary" data-testid="kv-key-count">{list && countText(list)}</span>
          {!readOnly && (
            <Button size="sm" variant="ghost" aria-label="New key" onClick={props.onNew}>
              <PlusIcon className="w-4 h-4" />
            </Button>
          )}
        </div>
        {!parsed && (
          <p className="text-xs text-status-warning-text">
            In a pattern, * and &gt; stand for a whole part of the key, like <span className="font-mono">orders.*</span> or{' '}
            <span className="font-mono">orders.&gt;</span>. To search for a part of a name, leave them out.
          </p>
        )}
        {list?.incomplete && (
          <p className="text-xs text-status-warning-text" data-testid="kv-keys-incomplete">
            This bucket has too many keys to read them all, so other keys may match too. A pattern like{' '}
            <span className="font-mono">orders.&gt;</span> finds them.
          </p>
        )}
        <label className="flex items-center gap-2 text-xs text-content-secondary">
          <Toggle size="xs" checked={showsDeleted} onChange={props.onShowDeleted} label="Show deleted keys" />
          Show deleted keys
        </label>
        <LiveUpdates
          isOn={isLive}
          onChange={(on) => {
            setIsLive(on)
            if (!on) setView('keys')
          }}
          watch={watch}
        />
        {isLive && (
          <Tabs
            variant="pills"
            label="Key list view"
            idPrefix="kv-list"
            className="w-fit"
            value={view}
            onChange={(next) => setView(next as 'keys' | 'changes')}
            tabs={[
              { value: 'keys', label: 'Keys' },
              { value: 'changes', label: `Changes (${changes.filter((change) => !isGap(change)).length})` },
            ]}
          />
        )}
      </div>

      <div ref={setScroller} className="flex-1 overflow-auto" {...(isLive ? tabPanelProps('kv-list', view) : {})}>
        {isLive && view === 'changes' ? <KeyChanges changes={changes} selected={selected} onSelect={props.onSelect} /> : keysView()}
      </div>
    </>
  )
}

function KeyRow({ item: { name, operation }, selected, edited, readOnly, onSelect, onRemove }: KeyListProps & { item: KVKey }) {
  const isThere = operation === 'put'
  return (
    <div className={`pr-2 border-b hover:bg-surface-secondary flex items-center justify-between group ${selected === name ? 'bg-accent-light' : ''}`}>
      <button
        type="button"
        title={name}
        aria-current={selected === name ? 'true' : undefined}
        className={`w-full text-left p-2 text-sm truncate flex-1 min-w-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus rounded ${
          isThere ? '' : 'text-content-tertiary'
        }`}
        onClick={() => onSelect(name)}
      >
        {name}
        {edited.has(name) && (
          <span
            role="img"
            aria-label="Unsaved changes"
            title="Unsaved changes"
            className="ml-1.5 inline-block h-1.5 w-1.5 rounded-full bg-amber-500 align-middle"
          />
        )}
      </button>
      {!isThere && <Badge size="sm" className="shrink-0">{operation === 'delete' ? 'deleted' : 'purged'}</Badge>}
      {isThere && !readOnly && (
        <div className="flex gap-1 shrink-0 opacity-0 group-hover:opacity-100 focus-within:opacity-100">
          <Tooltip content="Purge: remove the key and its history">
            <button onClick={() => onRemove('purge', name)} className="p-1 hover:text-status-error-text" aria-label={`Purge key ${name}`}>
              <EraserIcon className="w-3.5 h-3.5" />
            </button>
          </Tooltip>
          <Tooltip content="Delete: keep the history">
            <button onClick={() => onRemove('delete', name)} className="p-1 hover:text-status-error-text" aria-label={`Delete key ${name}`}>
              <CloseIcon className="w-3.5 h-3.5" />
            </button>
          </Tooltip>
        </div>
      )}
    </div>
  )
}
