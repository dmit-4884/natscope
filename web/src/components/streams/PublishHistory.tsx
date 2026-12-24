import { useState, useMemo, useEffect, useCallback } from 'react'
import { usePublishHistory, type PublishHistoryEntry } from '@/contexts/messages'
import JsonTreeViewer from '@/components/messages/JsonTreeViewer'
import { CopyIcon, QueryErrorState, SearchIcon } from '@/components/ui'
import Tooltip from '@/components/common/Tooltip'
import { formatBytes, formatMonthDay, formatTime } from '@/utils/formatters'
import { toast } from '@/utils/toast'
import { copyText } from '@/utils/clipboard'
import { placeholdersIn } from '@/utils/helpers'
import { rowsOfHeaders } from '@/utils/messageHeaders'
import { parseJson } from '@/utils/json'
import { formatJsonText } from '@/utils/jsonText'
import { loadPublishDraft } from '@/stores/drafts/publishDraft'
import { extractWildcardValues, countWildcards } from './publish/subjectPatternUtils'

const ENCODING_LABELS: Record<string, string> = {
  json: 'JSON',
  protobuf: 'Protobuf',
  text: 'Text',
}

const NO_ENTRIES: PublishHistoryEntry[] = []

interface PublishHistoryProps {
  streamName: string | null
  connectionId: string | null
  /** Runs once an entry is in the publish form. */
  onLoaded?: () => void
}

function parseTree(text: string): object | null {
  try {
    const data = parseJson(text)
    return typeof data === 'object' ? data : null
  } catch {
    return null
  }
}

/** A JSON object or array as a tree, any other payload as the text it is. */
function EntryPayload({ text }: { text: string }) {
  const tree = parseTree(text)
  if (tree) return <JsonTreeViewer data={tree} title="" defaultExpanded={true} searchable={false} />
  return (
    <pre
      data-testid="history-payload-text"
      className="max-h-96 overflow-auto rounded-lg border border-border bg-surface-primary p-3 font-mono text-sm whitespace-pre-wrap break-all text-content-primary"
    >
      {text || <span className="text-content-tertiary">No body</span>}
    </pre>
  )
}

function EntryDetails({
  entry,
  onLoadIntoForm,
}: {
  entry: PublishHistoryEntry
  onLoadIntoForm: ((entry: PublishHistoryEntry) => void) | null
}) {
  const handleCopy = async () => {
    await copyText(formatJsonText(entry.payload_json) ?? entry.payload_json, 'Payload copied to clipboard')
  }

  return (
    <div className="bg-slate-50 border-l-2 border-l-blue-500 px-4 py-2 space-y-2">
      {!entry.success && entry.error && (
        <div
          className="px-2 py-1.5 bg-status-error-bg border border-red-200 rounded text-xs text-red-700 break-words"
          data-testid="history-entry-error"
        >
          <span className="font-semibold">Failed:</span> {entry.error}
        </div>
      )}
      <div className="flex items-center gap-2">
        {onLoadIntoForm && !entry.payload_truncated && (
          <Tooltip content="Fill the publish form with this entry's subject and payload">
            <button
              onClick={() => onLoadIntoForm(entry)}
              className="flex items-center gap-1 px-2 py-1 text-xs font-medium text-accent-text bg-accent-light hover:bg-accent-muted rounded transition-colors"
              data-testid="history-load-into-form"
            >
              <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 16l-4-4m0 0l4-4m-4 4h14m-5 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h7a3 3 0 013 3v1" />
              </svg>
              Load into form
            </button>
          </Tooltip>
        )}
        {entry.payload_truncated ? (
          <span className="text-xs text-content-tertiary" data-testid="history-payload-clipped">
            History keeps only the beginning of a payload this large ({formatBytes(entry.payload_size)}), so it cannot be copied or sent again from here.
          </span>
        ) : (
          <button
            onClick={handleCopy}
            className="flex items-center gap-1 px-2 py-1 text-xs font-medium text-content-secondary bg-surface-tertiary hover:bg-surface-hover rounded transition-colors"
            data-testid="history-copy-payload"
          >
            <CopyIcon className="w-3.5 h-3.5" />
            Copy payload
          </button>
        )}
        {entry.success && entry.sequence != null && (
          <span className="ml-auto text-xs text-content-muted font-mono" title="Stream sequence">
            seq {entry.sequence}
          </span>
        )}
      </div>
      <EntryPayload text={entry.payload_json} />
    </div>
  )
}

export default function PublishHistory({ streamName, connectionId, onLoaded }: PublishHistoryProps) {
  const [selectedEntry, setSelectedEntry] = useState<PublishHistoryEntry | null>(null)
  const [searchTerm, setSearchTerm] = useState('')
  const [showAllStreams, setShowAllStreams] = useState(!streamName)

  useEffect(() => {
    if (!streamName) {
      setShowAllStreams(true)
    }
  }, [streamName])

  const [showsOlder, setShowsOlder] = useState(false)
  // A search looks at everything there is.
  const { data: history, isLoading, isPlaceholderData: areOlderLoading, error: historyError, isLoadingError, refetch } = usePublishHistory(connectionId, {
    all: showsOlder || searchTerm !== '',
    stream: !showAllStreams && streamName ? streamName : undefined,
  })
  const streamHistory = history?.entries ?? NO_ENTRIES
  const error = isLoadingError ? historyError : null

  const filteredHistory = useMemo(() => {
    if (!searchTerm) return streamHistory
    const term = searchTerm.toLowerCase()
    return streamHistory.filter(
      (entry) =>
        entry.subject.toLowerCase().includes(term) ||
        (entry.message_type || '').toLowerCase().includes(term) ||
        entry.payload_json.toLowerCase().includes(term)
    )
  }, [streamHistory, searchTerm])

  const loadIntoForm = useCallback(
    (entry: PublishHistoryEntry) => {
      if (!entry.subject_pattern || !streamName || !connectionId) return
      const wildcards = countWildcards(entry.subject_pattern)
        ? extractWildcardValues(entry.subject_pattern, entry.subject)
        : []
      // A text goes out byte for byte, so it comes back as it was; the layout of a Protobuf message is anybody's.
      const isProtobuf = entry.encoding_type === 'protobuf'
      const messageJson = (isProtobuf ? formatJsonText(entry.payload_json) : null) ?? entry.payload_json
      const headers = rowsOfHeaders(entry.headers)
      const undo = loadPublishDraft({ connectionId, streamName }, entry.subject_pattern, {
        messageJson,
        wildcards,
        headers,
        // The history holds what was sent: its placeholders are filled in, and the ones left belong to the message.
        literal: placeholdersIn([messageJson, ...headers.map(({ value }) => value)].join('\n')),
      })
      toast.success('Loaded into publish form', { action: { label: 'Undo', onClick: undo } })
      onLoaded?.()
    },
    [streamName, connectionId, onLoaded],
  )

  const canLoadIntoForm = (entry: PublishHistoryEntry) => !!entry.subject_pattern && !!streamName && entry.stream === streamName

  return (
    <div className="h-full flex flex-col">
      {/* Header */}
      <div className="p-4 border-b bg-surface-primary shrink-0">
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-sm font-semibold text-content-primary">Publish History</h3>
        </div>

        {/* Stream filter toggle */}
        <div className="flex items-center gap-2 mb-3">
          <button
            onClick={() => setShowAllStreams(false)}
            disabled={!streamName}
            className={`px-2 py-1 text-xs rounded transition-colors ${
              !showAllStreams && streamName
                ? 'bg-accent-muted text-accent-text'
                : 'text-content-tertiary hover:text-gray-700'
            } ${!streamName ? 'opacity-50 cursor-not-allowed' : ''}`}
          >
            Current Stream
          </button>
          <button
            onClick={() => setShowAllStreams(true)}
            className={`px-2 py-1 text-xs rounded transition-colors ${
              showAllStreams
                ? 'bg-accent-muted text-accent-text'
                : 'text-content-tertiary hover:text-gray-700'
            }`}
          >
            All Streams
          </button>
        </div>

        {/* Search */}
        <div className="relative">
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search history..."
            aria-label="Search history"
            className="w-full px-3 py-1.5 text-sm border border-border-field rounded-md focus:ring-border-focus focus:border-border-focus pl-8"
          />
          <SearchIcon className="w-4 h-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-content-muted" />
        </div>
      </div>

      {/* History List */}
      <div className="flex-1 overflow-auto min-h-0">
        {isLoading ? (
          <div className="p-4 text-center text-content-tertiary text-sm reveal-after-delay">Loading...</div>
        ) : error ? (
          <QueryErrorState error={error} onRetry={() => void refetch()} />
        ) : filteredHistory.length === 0 ? (
          <div className="p-4 text-center text-content-tertiary text-sm">
            {!searchTerm ? 'No publish history yet' : areOlderLoading ? 'Searching the older entries…' : 'No matching entries'}
          </div>
        ) : (
          <div className="divide-y">
            {filteredHistory.map((entry) => (
              <div key={entry.id}>
                {/* Entry row */}
                <button
                  type="button"
                  aria-expanded={selectedEntry?.id === entry.id}
                  onClick={() => setSelectedEntry(selectedEntry?.id === entry.id ? null : entry)}
                  className={`w-full text-left px-4 py-3 cursor-pointer hover:bg-surface-secondary transition-colors ${
                    selectedEntry?.id === entry.id ? 'bg-accent-light border-l-2 border-l-blue-500' : ''
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 mb-1">
                        <span
                          role="img"
                          aria-label={entry.success ? 'Success' : 'Failed'}
                          className={`w-2 h-2 rounded-full ${entry.success ? 'bg-green-400' : 'bg-red-400'}`}
                        />
                        <span className="text-xs text-content-tertiary">
                          {formatMonthDay(entry.created_at)} {formatTime(entry.created_at)}
                        </span>
                      </div>
                      <span
                        className="block text-sm font-medium text-content-primary truncate"
                        title={entry.subject}
                      >
                        {entry.subject}
                      </span>
                      <div className="flex items-center gap-2 text-xs text-content-tertiary">
                        {showAllStreams && (
                          <span className="px-1.5 py-0.5 bg-surface-tertiary rounded font-mono">
                            {entry.stream}
                          </span>
                        )}
                        <span className={`px-1.5 py-0.5 rounded text-2xs font-medium ${
                          entry.encoding_type === 'protobuf'
                            ? 'bg-accent-muted text-accent-text'
                            : 'bg-status-warning-light text-amber-700'
                        }`}>
                          {ENCODING_LABELS[entry.encoding_type] ?? 'JSON'}
                        </span>
                        {entry.duplicate && (
                          <span className="px-1.5 py-0.5 rounded text-2xs font-medium bg-surface-tertiary text-content-secondary">
                            Duplicate
                          </span>
                        )}
                        {entry.message_type && (
                          <span className="truncate font-mono" title={entry.message_type}>
                            {entry.message_type}
                          </span>
                        )}
                      </div>
                    </div>
                    <span className="text-xs text-content-muted">{formatBytes(entry.payload_size)}</span>
                  </div>
                </button>

                {/* Inline details - shown under the selected message */}
                {selectedEntry?.id === entry.id && (
                  <EntryDetails entry={entry} onLoadIntoForm={canLoadIntoForm(entry) ? loadIntoForm : null} />
                )}
              </div>
            ))}
          </div>
        )}
        {!isLoading && !error && streamHistory.length > 0 && (
          <div className="px-4 py-3 border-t text-xs text-content-tertiary" data-testid="history-extent">
            {areOlderLoading ? (
              'Loading the older entries…'
            ) : history?.hasOlder ? (
              <>
                These are the {streamHistory.length} newest entries.{' '}
                <button type="button" onClick={() => setShowsOlder(true)} className="text-accent hover:text-accent-hover underline">
                  Show older ones
                </button>
              </>
            ) : (
              'Natscope keeps the last 1,000 messages you sent, on all connections and streams together.'
            )}
          </div>
        )}
      </div>
    </div>
  )
}
