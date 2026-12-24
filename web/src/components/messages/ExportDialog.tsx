import { useState, useRef, useEffect } from 'react'
import type { FilterValues } from '@/types/messages'
import type { Message } from '@/types/nats'
import { FieldErrors, Modal, NumberField, DownloadIcon } from '@/components/ui'
import { datedFileName, downloadBlob } from '@/utils/download'
import { formatCount } from '@/utils/formatters'
import { getErrorMessage } from '@/api/errors'
import { getMessages, searchMessages } from '@/api/messages'
import { readStored } from '@/contexts/messages'
import { useMessagesPolicy, type ExportFormat } from '@/contexts/settings'
import { plural } from '@/utils/plural'
import { toast } from '@/utils/toast'
import { createExportSerializer, decodedInPart } from './exportFormat'
import { walkRange, walkSearch, type WalkRangeResult } from './exportRange'
import { FilterChipList } from './FilterChips'
import { toExportQuery } from './searchQuery'
import { withFullPayloads } from './fullPayloads'

type ExportScope = 'loaded' | 'range'

// Range-walk page size; matches backend DefaultMaxMessageLimit (500) — higher
// is clamped server-side.
const RANGE_PAGE_SIZE = 500

// The file is assembled in browser memory, so the range is capped well below the
// 10M the settings allow.
const MAX_RANGE_LIMIT = 1_000_000

/** Why an export of the list stopped when the dialog went away: nothing of it is saved then. */
const DISMISSED = 'dismissed'

const LIMIT_LABEL: Record<ExportScope, string> = { loaded: 'Message Limit', range: 'Range Limit (hard cap)' }

const MAX_NAMED_RANGES = 3

/** What a range export lacks because the stream lost messages while it was read, as sentences; empty for nothing. */
function streamLosses({ lost, deleted }: Pick<WalkRangeResult, 'lost' | 'deleted'>): string[] {
  const losses: string[] = []
  if (lost.length > 0) {
    const named = lost.slice(0, MAX_NAMED_RANGES).map((r) => (r.from === r.to ? `#${r.from}` : `#${r.from} to #${r.to}`))
    if (lost.length > named.length) named.push(`${lost.length - named.length} more ranges`)
    losses.push(`Not in the file: ${named.join(', ')}. They left the stream before the export reached them.`)
  }
  if (deleted > 0) {
    losses.push(`${plural(deleted, 'message')} ${deleted === 1 ? 'was' : 'were'} deleted meanwhile; those not read by then are not in the file.`)
  }
  return losses
}

interface ExportOptions {
  format: ExportFormat
  scope: ExportScope
  includeMetadata: boolean
  includeHeaders: boolean
  includeDecoded: boolean
  limit?: number
  rangeLimit?: number
}

interface ExportDialogProps {
  isOpen: boolean
  onClose: () => void
  /** The messages of the list, with its filters applied. */
  messages: Message[]
  streamName: string
  totalCount?: number
  /** Connection id — required for the server-side "range" export walk. */
  connectionId?: string | null
  /** Stream's first sequence — where the range walk starts. */
  streamFirstSeq?: number
  /** The filters of the list; the export from the server applies them all. */
  filters: FilterValues
  listDirection: 'forward' | 'backward'
}

export default function ExportDialog({
  isOpen,
  onClose,
  messages,
  streamName,
  totalCount,
  connectionId,
  streamFirstSeq,
  filters,
  listDirection,
}: ExportDialogProps) {
  const msgPolicy = useMessagesPolicy()
  const [options, setOptions] = useState<ExportOptions>(() => ({
    format: msgPolicy.defaultExportFormat,
    scope: 'loaded',
    includeMetadata: true,
    includeHeaders: false,
    includeDecoded: true,
    limit: 1000,
    rangeLimit: Math.min(msgPolicy.exportRangeLimit, MAX_RANGE_LIMIT),
  }))
  const patchOptions = (patch: Partial<ExportOptions>) => setOptions((prev) => ({ ...prev, ...patch }))
  const [wrongFields, setWrongFields] = useState<string[]>([])
  const [isExporting, setIsExporting] = useState(false)
  // Range-export progress: number fetched so far.
  const [rangeProgress, setRangeProgress] = useState<number | null>(null)
  const running = useRef<AbortController | null>(null)

  useEffect(() => () => running.current?.abort(DISMISSED), [])

  const warnAboutIncomplete = (count: number) => {
    if (count > 0) {
      toast.warning(`${plural(count, 'message')} did not decode in full: decode_problems says what is missing, raw_base64 has the bytes`)
    }
  }

  const query = toExportQuery(filters, listDirection)
  const hasFilters = query !== null || filters.subject.trim() !== ''
  const rangeLimit = options.rangeLimit || Math.min(msgPolicy.exportRangeLimit, MAX_RANGE_LIMIT)

  const exportCount = Math.min(messages.length, options.limit || messages.length)

  const serializerOptions = () => ({
    format: options.format,
    includeMetadata: options.includeMetadata,
    includeHeaders: options.includeHeaders,
    includeDecoded: options.includeDecoded,
  })

  const download = (parts: BlobPart[], mime: string, extension: string) =>
    downloadBlob(new Blob(parts, { type: mime }), datedFileName(`${streamName}-messages`, extension, { withTime: true }))

  // Server-side full-range export: page forward from first seq, full payloads
  // (max_payload_bytes: 0), up to limit.
  const handleRangeExport = async () => {
    if (!connectionId) {
      toast.error('Range export needs an active connection')
      return
    }
    const limit = rangeLimit
    const serializer = createExportSerializer(serializerOptions())
    const parts: BlobPart[] = [serializer.begin()]
    const controller = new AbortController()
    running.current = controller
    setIsExporting(true)
    setRangeProgress(0)
    let incomplete = 0
    try {
      const walk = {
        limit,
        signal: controller.signal,
        onProgress: setRangeProgress,
        onPage: (messages: Message[]) => {
          if (options.includeDecoded) incomplete += messages.filter(decodedInPart).length
          parts.push(new Blob([serializer.chunk(messages)]))
        },
      }
      // Zero asks for whole payloads: a preview would corrupt the export.
      const result = query
        ? await walkSearch(
            (cursor, signal) =>
              searchMessages(streamName, { connection_id: connectionId, ...query, cursor_seq: cursor, max_payload_bytes: 0 }, signal),
            walk,
          )
        : await walkRange(
            (startSeq, signal) =>
              getMessages(
                streamName,
                {
                  connection_id: connectionId,
                  start_seq: startSeq || undefined,
                  limit: RANGE_PAGE_SIZE,
                  direction: 'forward',
                  subject_filter: filters.subject.trim() || undefined,
                  max_payload_bytes: 0,
                },
                signal,
              ),
            { ...walk, startSeq: streamFirstSeq ?? 0 },
          )

      if (result.count === 0) {
        if (result.error !== undefined) throw result.error
        if (result.aborted) {
          toast.info('Export cancelled')
          return
        }
      }
      parts.push(serializer.end())
      download(parts, serializer.mime, serializer.extension)
      const saved = formatCount(result.count)
      const losses = streamLosses(result)
      if (result.error !== undefined) {
        toast.error(`Export stopped, ${saved} messages saved: ${getErrorMessage(result.error)}`)
      } else if (result.aborted) {
        toast.warning(`Export cancelled, ${saved} of ${formatCount(limit)} messages saved`)
      } else if (result.truncated) {
        toast.warning(`Exported first ${saved} messages (limit reached)`)
      } else if (losses.length > 0) {
        toast.warning(`Exported ${saved} messages, but the stream lost some while it was read`)
      } else {
        toast.success(`Exported ${saved} messages`)
      }
      for (const loss of losses) toast.warning(loss)
      warnAboutIncomplete(incomplete)
      onClose()
    } catch (error) {
      toast.error(`Export failed: ${getErrorMessage(error)}`)
    } finally {
      setIsExporting(false)
      setRangeProgress(null)
      running.current = null
    }
  }

  const handleExport = async () => {
    if (options.scope === 'range') {
      await handleRangeExport()
      return
    }
    const controller = new AbortController()
    running.current = controller
    setIsExporting(true)
    try {
      const selected = messages.slice(0, exportCount)
      const { messages: exported, missing } = connectionId
        ? await withFullPayloads(
            selected,
            (message, signal) => readStored(connectionId, streamName, message, signal),
            controller.signal,
          )
        : { messages: selected, missing: selected.filter((m) => m.truncated).length }
      if (controller.signal.aborted) return
      const serializer = createExportSerializer(serializerOptions())
      download([serializer.begin(), serializer.chunk(exported), serializer.end()], serializer.mime, serializer.extension)
      if (missing > 0) {
        toast.warning(`${plural(missing, 'message')} could not be loaded in full, so the file holds only the beginning of the payload`)
      }
      if (options.includeDecoded) warnAboutIncomplete(exported.filter(decodedInPart).length)
      onClose()
    } catch (error) {
      if (controller.signal.aborted) return
      // The loads still in flight serve no file any more.
      controller.abort()
      toast.error(`Export failed: ${getErrorMessage(error)}`)
    } finally {
      setIsExporting(false)
      running.current = null
    }
  }

  // A cancelled range export saves what it has and closes the dialog itself.
  const handleCancel = () => {
    if (running.current && options.scope === 'range') {
      running.current.abort()
      return
    }
    running.current?.abort(DISMISSED)
    onClose()
  }

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Export Messages">
      <FieldErrors onChange={setWrongFields}>
        {/* Content */}
        <div className="px-6 py-4 space-y-5 overflow-y-auto">
          {/* Format Selection */}
          <div role="group" aria-labelledby="export-format">
            <span id="export-format" className="block text-sm font-medium text-gray-700 mb-2">Format</span>
            <div className="grid grid-cols-3 gap-2">
              {(['json', 'ndjson', 'csv'] as ExportFormat[]).map((format) => (
                <button
                  key={format}
                  type="button"
                  aria-pressed={options.format === format}
                  onClick={() => patchOptions({ format })}
                  className={`px-3 py-2 text-sm font-medium rounded-md border transition-colors ${
                    options.format === format
                      ? 'border-border-focus bg-accent-light text-accent-text'
                      : 'border-border-strong text-gray-700 hover:bg-surface-secondary'
                  }`}
                >
                  {format.toUpperCase()}
                </button>
              ))}
            </div>
            <p className="mt-1 text-xs text-content-tertiary">
              {options.format === 'json' && 'Pretty-printed JSON array'}
              {options.format === 'ndjson' && 'Newline-delimited JSON (one object per line)'}
              {options.format === 'csv' && 'Comma-separated values'}
            </p>
          </div>

          {/* Scope Selection */}
          <div role="group" aria-labelledby="export-scope">
            <span id="export-scope" className="block text-sm font-medium text-gray-700 mb-2">Export Scope</span>
            <div className="space-y-2">
              <label className="flex items-center gap-2">
                <input
                  type="radio"
                  name="scope"
                  value="loaded"
                  checked={options.scope === 'loaded'}
                  onChange={() => patchOptions({ scope: 'loaded' })}
                  className="text-accent focus:ring-border-focus"
                />
                <span className="text-sm text-gray-700">
                  Messages in the list ({messages.length})
                  {totalCount && totalCount > messages.length && (
                    <span className="text-content-muted ml-1">
                      of {totalCount} in stream
                    </span>
                  )}
                </span>
              </label>
              <label className={`flex items-center gap-2 ${connectionId ? '' : 'opacity-50'}`}>
                <input
                  type="radio"
                  name="scope"
                  value="range"
                  checked={options.scope === 'range'}
                  disabled={!connectionId}
                  onChange={() => patchOptions({ scope: 'range' })}
                  className="text-accent focus:ring-border-focus"
                  data-testid="export-scope-range"
                />
                <span className="text-sm text-gray-700">
                  {hasFilters ? 'Everything that matches the filters, from the server' : 'Full range from server'}{' '}
                  {!hasFilters && totalCount != null && <span className="text-content-muted">(~{formatCount(totalCount)} in stream)</span>}
                </span>
              </label>
            </div>
            {options.scope === 'range' && (
              <div className="mt-1.5 space-y-1 text-xs text-content-tertiary">
                <p>
                  Reads the stream on the server with whole payloads, oldest first, up to the limit below.{' '}
                  {hasFilters ? 'Only what these filters let through is exported:' : 'No filter is set, so every message is exported.'}
                </p>
                {hasFilters && <FilterChipList filters={filters} />}
                <p>
                  The file is built in the browser, so very large exports need a lot of memory (up to{' '}
                  {formatCount(MAX_RANGE_LIMIT)} messages at most). Cancel keeps what was fetched so far.
                </p>
              </div>
            )}
          </div>

          {/* Options */}
          <div role="group" aria-labelledby="export-options">
            <span id="export-options" className="block text-sm font-medium text-gray-700 mb-2">Options</span>
            <div className="space-y-2">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={options.includeMetadata}
                  onChange={(e) => patchOptions({ includeMetadata: e.target.checked })}
                  className="text-accent focus:ring-border-focus rounded"
                />
                <span className="text-sm text-gray-700">Include metadata (sequence, subject, timestamp)</span>
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={options.includeHeaders}
                  onChange={(e) => patchOptions({ includeHeaders: e.target.checked })}
                  className="text-accent focus:ring-border-focus rounded"
                />
                <span className="text-sm text-gray-700">Include message headers</span>
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={options.includeDecoded}
                  onChange={(e) => patchOptions({ includeDecoded: e.target.checked })}
                  className="text-accent focus:ring-border-focus rounded"
                />
                <span className="text-sm text-gray-700">Include decoded protobuf data</span>
              </label>
            </div>
          </div>

          {/* Limit */}
          <div>
            <label htmlFor="export-limit" className="block text-sm font-medium text-gray-700 mb-2">
              {LIMIT_LABEL[options.scope]}
            </label>
            <div className="flex items-start gap-2">
              <NumberField
                key={options.scope}
                id="export-limit"
                size="sm"
                className="w-40"
                optional
                min={1}
                max={MAX_RANGE_LIMIT}
                value={(options.scope === 'range' ? options.rangeLimit : options.limit) ?? null}
                onChange={(limit) => patchOptions({ [options.scope === 'range' ? 'rangeLimit' : 'limit']: limit ?? undefined })}
                placeholder={options.scope === 'range' ? String(rangeLimit) : 'No limit'}
                data-testid="export-limit"
              />
              <span className="py-1.5 text-sm text-content-tertiary">messages</span>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between px-6 py-4 border-t bg-surface-secondary rounded-b-lg">
          <div className="text-sm text-content-secondary" data-testid="export-status">
            {options.scope === 'range' ? (
              rangeProgress != null ? (
                <span>
                  Fetched <strong>{formatCount(rangeProgress)}</strong> messages…
                </span>
              ) : (
                <span>
                  Up to <strong>{formatCount(rangeLimit)}</strong> messages
                </span>
              )
            ) : (
              <span>
                Exporting <strong>{exportCount}</strong> messages
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={handleCancel}
              data-testid="export-cancel"
              className="px-4 py-2 text-sm font-medium text-gray-700 hover:bg-surface-tertiary rounded-md"
            >
              Cancel
            </button>
            <button
              onClick={handleExport}
              disabled={isExporting || wrongFields.length > 0 || (options.scope !== 'range' && exportCount === 0)}
              data-testid="export-confirm"
              className="px-4 py-2 text-sm font-medium text-content-inverse bg-accent hover:bg-accent-hover rounded-md disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
            >
              {isExporting ? (
                <>
                  <svg className="animate-spin h-4 w-4" fill="none" viewBox="0 0 24 24" aria-hidden="true">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                  </svg>
                  Exporting...
                </>
              ) : (
                <>
                  <DownloadIcon className="w-4 h-4" />
                  Export
                </>
              )}
            </button>
          </div>
        </div>
      </FieldErrors>
    </Modal>
  )
}
