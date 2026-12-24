import { useState, useMemo, useEffect, useCallback, useRef } from 'react'
import { diffJson, type Change } from 'diff'
import { type Message } from '@/types/nats'
import { useStreamMessage } from '@/contexts/messages'
import { QueryErrorState, Spinner } from '@/components/ui'
import { readableHeaders } from '@/utils/messageHeaders'
import { sequenceLabel } from '@/shared/domain/sequence'
import { useDialogA11y } from '@/hooks/useDialogA11y'
import { decodeBase64ToBytes } from '@/utils/base64'
import { formatDateTime } from '@/utils/formatters'
import { bytesToHex } from '@/utils/hex'
import { ExactNumber, parseJson, stringifyJson } from '@/utils/json'
import { usePreferencesStore } from '@/stores/preferencesStore'
import { WindowedRows } from '../common/WindowedRows'
import { lineDiff, type LineDiff } from './lineDiff'
import { editablePayload } from './resend'

interface MessageDiffViewerProps {
  messageA: Message | null
  messageB: Message | null
  connectionId?: string
  streamName?: string
  onClose: () => void
}

type DiffMode = 'unified' | 'side-by-side'

const HEX_BYTES_PER_LINE = 16

/** The bytes in hex, sixteen to a line, so that a line diff shows where they differ. */
function hexLines(base64: string): string {
  const pairs = bytesToHex(decodeBase64ToBytes(base64)).match(/../g) ?? []
  const lines: string[] = []
  for (let i = 0; i < pairs.length; i += HEX_BYTES_PER_LINE) lines.push(pairs.slice(i, i + HEX_BYTES_PER_LINE).join(' '))
  return lines.join('\n')
}

/** The payloads to compare: as JSON or text when both have such a form, else both in hex. */
function comparablePayloads(a: Message, b: Message): [string, string] {
  const payloadA = editablePayload({ dataBase64: a.data_base64, decoded: a.decoded })
  const payloadB = editablePayload({ dataBase64: b.data_base64, decoded: b.decoded })
  if (payloadA.binary || payloadB.binary) return [hexLines(a.data_base64), hexLines(b.data_base64)]
  return [payloadA.text, payloadB.text]
}

/** The JSON text with its object keys in order, so that key order alone is no difference. */
function sortedJson(text: string): string {
  const sort = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(sort)
    if (value === null || typeof value !== 'object' || value instanceof ExactNumber) return value
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, sort(v)]))
  }
  return stringifyJson(sort(parseJson(text)), 2)
}

interface DiffLine {
  type: 'added' | 'removed' | 'unchanged'
  content: string
  oldLineNum?: number
  newLineNum?: number
}

function computeDiffLines(changes: Change[]): DiffLine[] {
  const lines: DiffLine[] = []
  let oldLine = 1
  let newLine = 1

  for (const change of changes) {
    const content = change.value.endsWith('\n')
      ? change.value.slice(0, -1)
      : change.value
    const splitLines = content.split('\n')

    for (const line of splitLines) {
      if (change.removed) {
        lines.push({ type: 'removed', content: line, oldLineNum: oldLine++ })
      } else if (change.added) {
        lines.push({ type: 'added', content: line, newLineNum: newLine++ })
      } else {
        lines.push({ type: 'unchanged', content: line, oldLineNum: oldLine++, newLineNum: newLine++ })
      }
    }
  }

  return lines
}

function computeSideBySideLines(changes: Change[]): { left: DiffLine[]; right: DiffLine[] } {
  const left: DiffLine[] = []
  const right: DiffLine[] = []
  let oldLine = 1
  let newLine = 1

  for (const change of changes) {
    const content = change.value.endsWith('\n')
      ? change.value.slice(0, -1)
      : change.value
    const splitLines = content.split('\n')

    if (change.removed) {
      for (const line of splitLines) {
        left.push({ type: 'removed', content: line, oldLineNum: oldLine++ })
        right.push({ type: 'removed', content: '', newLineNum: undefined })
      }
    } else if (change.added) {
      for (const line of splitLines) {
        left.push({ type: 'added', content: '', oldLineNum: undefined })
        right.push({ type: 'added', content: line, newLineNum: newLine++ })
      }
    } else {
      for (const line of splitLines) {
        left.push({ type: 'unchanged', content: line, oldLineNum: oldLine++ })
        right.push({ type: 'unchanged', content: line, newLineNum: newLine++ })
      }
    }
  }

  return { left, right }
}

const DIFF_ROW_HEIGHT_PX = 20

const LINE_BACKGROUND: Record<DiffLine['type'], string> = {
  added: 'bg-status-success-light',
  removed: 'bg-status-error-light',
  unchanged: '',
}

function LineNumber({ value }: { value?: number }) {
  return (
    <div className="w-12 flex-shrink-0 px-2 py-0.5 text-right select-none text-content-tertiary bg-surface-secondary border-r border-border">
      {value ?? ''}
    </div>
  )
}

/** One side of a line in the side-by-side view; `own` is the change this side shows. */
function SideCell({ line, lineNumber, own, sign }: { line: DiffLine; lineNumber?: number; own: DiffLine['type']; sign: string }) {
  const background = line.type === 'unchanged' ? '' : line.type === own ? LINE_BACKGROUND[own] : 'bg-surface-secondary'
  return (
    <div className={`flex min-w-0 text-xs font-mono ${background}`}>
      <LineNumber value={lineNumber} />
      <div className="w-5 flex-shrink-0 text-center py-0.5 select-none text-content-tertiary">{line.type === own ? sign : ''}</div>
      <div className="px-2 py-0.5 whitespace-pre flex-1 min-w-0 overflow-x-auto">{line.content}</div>
    </div>
  )
}

function DiffBody({ changes, mode, labelA, labelB, emptyText }: { changes: Change[]; mode: DiffMode; labelA: string; labelB: string; emptyText: string }) {
  const unifiedLines = useMemo(() => computeDiffLines(changes), [changes])
  const sideBySide = useMemo(() => computeSideBySideLines(changes), [changes])
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null)
  const hasChanges = changes.some((c) => c.added || c.removed)

  if (!hasChanges) return <div className="text-center py-8 text-content-tertiary text-sm">{emptyText}</div>

  return (
    <div className="border rounded-lg overflow-hidden">
      <div ref={setScroller} tabIndex={0} role="region" aria-label="Differences" className="max-h-[50vh] overflow-auto">
        {mode === 'unified' ? (
          <WindowedRows
            count={unifiedLines.length}
            scroller={scroller}
            rowHeight={DIFF_ROW_HEIGHT_PX}
            measured
            renderRow={(index) => {
              const line = unifiedLines[index]
              return (
                <div className={`flex text-xs font-mono ${LINE_BACKGROUND[line.type]}`}>
                  <LineNumber value={line.oldLineNum} />
                  <LineNumber value={line.newLineNum} />
                  <div className="w-5 flex-shrink-0 text-center py-0.5 select-none text-content-tertiary">
                    {line.type === 'added' ? '+' : line.type === 'removed' ? '-' : ' '}
                  </div>
                  <div className="px-2 py-0.5 whitespace-pre flex-1 min-w-0 overflow-x-auto">{line.content}</div>
                </div>
              )
            }}
          />
        ) : (
          <>
            <div className="sticky top-0 z-10 grid grid-cols-2 text-2xs font-medium text-content-tertiary bg-surface-secondary border-b border-border">
              <div className="px-3 py-1 border-r border-border">{labelA}</div>
              <div className="px-3 py-1">{labelB}</div>
            </div>
            <WindowedRows
              count={sideBySide.left.length}
              scroller={scroller}
              rowHeight={DIFF_ROW_HEIGHT_PX}
              measured
              renderRow={(index) => (
                <div className="grid grid-cols-2 divide-x divide-border">
                  <SideCell line={sideBySide.left[index]} lineNumber={sideBySide.left[index].oldLineNum} own="removed" sign="-" />
                  <SideCell line={sideBySide.right[index]} lineNumber={sideBySide.right[index].newLineNum} own="added" sign="+" />
                </div>
              )}
            />
          </>
        )}
      </div>
    </div>
  )
}

export default function MessageDiffViewer({
  messageA: listA,
  messageB: listB,
  connectionId,
  streamName,
  onClose,
}: MessageDiffViewerProps) {
  const [mode, setMode] = useState<DiffMode>('unified')
  const canFetch = !!connectionId && !!streamName
  const fullA = useStreamMessage(connectionId ?? null, streamName ?? null, listA?.truncated && canFetch ? listA.sequence : null)
  const fullB = useStreamMessage(connectionId ?? null, streamName ?? null, listB?.truncated && canFetch ? listB.sequence : null)
  const wantsFull = (list: Message | null) => !!list?.truncated && canFetch
  const messageA = wantsFull(listA) ? (fullA.data ?? null) : listA
  const messageB = wantsFull(listB) ? (fullB.data ?? null) : listB
  const loadError = (wantsFull(listA) && fullA.error) || (wantsFull(listB) && fullB.error) || null
  const loadingFull = !loadError && ((wantsFull(listA) && !fullA.data) || (wantsFull(listB) && !fullB.data))
  const stillClipped = !canFetch && (!!listA?.truncated || !!listB?.truncated)
  const retryFull = () => {
    if (fullA.error) void fullA.refetch()
    if (fullB.error) void fullB.refetch()
  }

  // Resizable dialog state — persisted in preferences
  const getPanelSize = usePreferencesStore((s) => s.getPanelSize)
  const setPanelSize = usePreferencesStore((s) => s.setPanelSize)

  const [dialogSize, setDialogSize] = useState(() => ({
    width: getPanelSize('diff-width', Math.min(1200, window.innerWidth - 80)),
    height: getPanelSize('diff-height', window.innerHeight - 80),
  }))
  const { dialogRef, onKeyDown } = useDialogA11y<HTMLDivElement>(true, onClose)
  const isResizing = useRef(false)
  const resizeEdge = useRef<string>('')
  // Track the active resize listeners so they're removed if the dialog unmounts
  // mid-drag (handleMouseUp only fires on a completed drag).
  const activeResizeListeners = useRef<{ move: (e: MouseEvent) => void; up: () => void } | null>(null)
  useEffect(
    () => () => {
      if (activeResizeListeners.current) {
        document.removeEventListener('mousemove', activeResizeListeners.current.move)
        document.removeEventListener('mouseup', activeResizeListeners.current.up)
      }
    },
    [],
  )

  const handleResizeStart = useCallback((e: React.MouseEvent, edge: string) => {
    e.preventDefault()
    e.stopPropagation()
    isResizing.current = true
    resizeEdge.current = edge
    const startX = e.clientX
    const startY = e.clientY
    const startW = dialogSize.width
    const startH = dialogSize.height
    let lastSize = { width: startW, height: startH }

    const handleMouseMove = (ev: MouseEvent) => {
      const dx = ev.clientX - startX
      const dy = ev.clientY - startY
      const newSize = { ...dialogSize }

      if (edge.includes('e')) newSize.width = Math.max(500, Math.min(startW + dx, window.innerWidth - 40))
      if (edge.includes('w')) newSize.width = Math.max(500, Math.min(startW - dx, window.innerWidth - 40))
      if (edge.includes('s')) newSize.height = Math.max(300, Math.min(startH + dy, window.innerHeight - 40))
      if (edge.includes('n')) newSize.height = Math.max(300, Math.min(startH - dy, window.innerHeight - 40))

      lastSize = newSize
      setDialogSize(newSize)
    }

    const handleMouseUp = () => {
      isResizing.current = false
      document.removeEventListener('mousemove', handleMouseMove)
      document.removeEventListener('mouseup', handleMouseUp)
      activeResizeListeners.current = null
      setPanelSize('diff-width', lastSize.width)
      setPanelSize('diff-height', lastSize.height)
    }

    activeResizeListeners.current = { move: handleMouseMove, up: handleMouseUp }
    document.addEventListener('mousemove', handleMouseMove)
    document.addEventListener('mouseup', handleMouseUp)
  }, [dialogSize, setPanelSize])

  const metadataDiff = useMemo(() => {
    if (!listA || !listB) return null

    return {
      sequence: { a: sequenceLabel(listA), b: sequenceLabel(listB) },
      subject: { a: listA.subject, b: listB.subject },
      timestamp: { a: formatDateTime(listA.timestamp), b: formatDateTime(listB.timestamp) },
    }
  }, [listA, listB])

  const hasHeaders = Object.keys(messageA?.headers ?? {}).length + Object.keys(messageB?.headers ?? {}).length > 0
  const headerChanges = useMemo(() => {
    if (!messageA || !messageB) return null
    return diffJson(readableHeaders(messageA.headers), readableHeaders(messageB.headers))
  }, [messageA, messageB])

  const payloadDiff = useMemo((): LineDiff | null => {
    if (!messageA || !messageB) return null

    const [payloadA, payloadB] = comparablePayloads(messageA, messageB)

    try {
      return lineDiff(sortedJson(payloadA), sortedJson(payloadB), true)
    } catch {
      return lineDiff(payloadA, payloadB)
    }
  }, [messageA, messageB])

  if (!listA || !listB) {
    return (
      <div className="fixed inset-0 z-50">
        <div className="fixed inset-0 bg-black/50" onClick={onClose} />
        <div
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-label="Message diff"
          tabIndex={-1}
          onKeyDown={onKeyDown}
          className="fixed top-[10%] left-1/2 -translate-x-1/2 w-full max-w-2xl bg-surface-primary rounded-xl shadow-xl border border-border overflow-hidden focus:outline-none"
        >
          <div className="flex items-center justify-between px-6 py-4 border-b border-border">
            <h2 className="text-lg font-semibold text-content-primary">Message Diff</h2>
            <button
              onClick={onClose}
              aria-label="Close diff"
              className="text-content-muted hover:text-content-secondary text-xl leading-none"
            >
              &times;
            </button>
          </div>
          <div className="px-6 py-12 text-center text-content-tertiary text-sm">
            Select two messages to compare
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="fixed inset-0 z-50">
      {/* Overlay */}
      <div className="fixed inset-0 bg-black/50" onClick={onClose} />

      {/* Dialog — resizable */}
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Message diff"
        tabIndex={-1}
        onKeyDown={onKeyDown}
        className="fixed bg-surface-primary rounded-xl shadow-xl border border-border overflow-hidden flex flex-col focus:outline-none"
        style={{
          width: `${dialogSize.width}px`,
          height: `${dialogSize.height}px`,
          maxWidth: '96vw',
          maxHeight: '96vh',
          top: '50%',
          left: '50%',
          transform: 'translate(-50%, -50%)',
        }}
      >
        {/* Resize handles */}
        <div className="absolute top-0 left-0 right-0 h-1.5 cursor-n-resize z-10" onMouseDown={(e) => handleResizeStart(e, 'n')} />
        <div className="absolute bottom-0 left-0 right-0 h-1.5 cursor-s-resize z-10" onMouseDown={(e) => handleResizeStart(e, 's')} />
        <div className="absolute top-0 bottom-0 left-0 w-1.5 cursor-w-resize z-10" onMouseDown={(e) => handleResizeStart(e, 'w')} />
        <div className="absolute top-0 bottom-0 right-0 w-1.5 cursor-e-resize z-10" onMouseDown={(e) => handleResizeStart(e, 'e')} />
        <div className="absolute top-0 left-0 w-3 h-3 cursor-nw-resize z-10" onMouseDown={(e) => handleResizeStart(e, 'nw')} />
        <div className="absolute top-0 right-0 w-3 h-3 cursor-ne-resize z-10" onMouseDown={(e) => handleResizeStart(e, 'ne')} />
        <div className="absolute bottom-0 left-0 w-3 h-3 cursor-sw-resize z-10" onMouseDown={(e) => handleResizeStart(e, 'sw')} />
        <div className="absolute bottom-0 right-0 w-3 h-3 cursor-se-resize z-10" onMouseDown={(e) => handleResizeStart(e, 'se')} />
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 sm:px-6 py-4 border-b border-border flex-shrink-0">
          <h2 className="text-lg font-semibold text-content-primary">Message Diff</h2>
          <div className="flex items-center gap-3">
            <div className="flex rounded-lg border border-border overflow-hidden text-xs">
              <button
                onClick={() => setMode('unified')}
                className={`px-3 py-1.5 ${mode === 'unified' ? 'bg-surface-tertiary text-content-primary font-medium' : 'text-content-tertiary hover:bg-surface-secondary'}`}
              >
                Unified
              </button>
              <button
                onClick={() => setMode('side-by-side')}
                className={`px-3 py-1.5 border-l border-border ${mode === 'side-by-side' ? 'bg-surface-tertiary text-content-primary font-medium' : 'text-content-tertiary hover:bg-surface-secondary'}`}
              >
                Side by Side
              </button>
            </div>
            <button
              onClick={onClose}
              aria-label="Close diff"
              className="text-content-muted hover:text-content-secondary text-xl leading-none"
            >
              &times;
            </button>
          </div>
        </div>

        {/* Content */}
        <div className="overflow-y-auto flex-1">
          {/* Metadata comparison */}
          {metadataDiff && (
            <div className="px-6 py-4 border-b border-border">
              <h3 className="text-xs font-medium text-content-tertiary uppercase tracking-wide mb-3">
                Metadata
              </h3>
              <div className="grid grid-cols-[auto_1fr_auto_1fr] gap-x-4 gap-y-2 text-sm items-center">
                {/* Header row */}
                <div className="text-xs text-content-muted"></div>
                <div className="text-xs text-content-muted font-medium">Message A</div>
                <div className="text-xs text-content-muted"></div>
                <div className="text-xs text-content-muted font-medium">Message B</div>

                {/* Sequence */}
                <div className="text-xs text-content-tertiary font-medium">Seq</div>
                <div className="font-mono text-gray-700">{metadataDiff.sequence.a}</div>
                <div className="text-gray-300">&rarr;</div>
                <div className={`font-mono ${metadataDiff.sequence.a !== metadataDiff.sequence.b ? 'text-green-700 font-semibold' : 'text-gray-700'}`}>
                  {metadataDiff.sequence.b}
                </div>

                {/* Subject */}
                <div className="text-xs text-content-tertiary font-medium">Subject</div>
                <div className="font-mono text-xs text-gray-700 truncate" title={metadataDiff.subject.a}>{metadataDiff.subject.a}</div>
                <div className="text-gray-300">&rarr;</div>
                <div className={`font-mono text-xs truncate ${metadataDiff.subject.a !== metadataDiff.subject.b ? 'text-green-700 font-semibold' : 'text-gray-700'}`} title={metadataDiff.subject.b}>
                  {metadataDiff.subject.b}
                </div>

                {/* Timestamp */}
                <div className="text-xs text-content-tertiary font-medium">Time</div>
                <div className="text-xs text-gray-700">{metadataDiff.timestamp.a}</div>
                <div className="text-gray-300">&rarr;</div>
                <div className={`text-xs ${metadataDiff.timestamp.a !== metadataDiff.timestamp.b ? 'text-green-700 font-semibold' : 'text-gray-700'}`}>
                  {metadataDiff.timestamp.b}
                </div>
              </div>
            </div>
          )}

          {loadError ? (
            <QueryErrorState error={loadError} title="Failed to load the full messages" onRetry={retryFull} />
          ) : loadingFull ? (
            <div className="flex items-center justify-center gap-2 py-10 text-sm text-content-tertiary">
              <Spinner />
              <span>Loading the full messages…</span>
            </div>
          ) : (
            <>
              {stillClipped && (
                <p className="px-6 pt-4 text-xs text-status-warning-text">
                  The list shows clipped payloads; this diff covers only the part that was loaded.
                </p>
              )}
              {hasHeaders && (
              <div className="px-6 py-4 border-b border-border">
                <h3 className="text-xs font-medium text-content-tertiary uppercase tracking-wide mb-3">Headers</h3>
                <DiffBody
                  changes={headerChanges ?? []}
                  mode={mode}
                  labelA={`Message A (seq ${sequenceLabel(listA)})`}
                  labelB={`Message B (seq ${sequenceLabel(listB)})`}
                  emptyText="No header differences"
                />
              </div>
              )}
              <div className="px-6 py-4">
                <h3 className="text-xs font-medium text-content-tertiary uppercase tracking-wide mb-3">Payload</h3>
                {payloadDiff?.coarse && (
                  <p className="mb-2 text-xs text-content-secondary">
                    These payloads differ in too many lines to pair them, so the changed part is shown as one block per
                    message.
                  </p>
                )}
                <DiffBody
                  changes={payloadDiff?.changes ?? []}
                  mode={mode}
                  labelA={`Message A (seq ${sequenceLabel(listA)})`}
                  labelB={`Message B (seq ${sequenceLabel(listB)})`}
                  emptyText={
                    messageA?.data_base64 === messageB?.data_base64
                      ? 'No payload differences'
                      : 'The payloads read the same, but their bytes differ'
                  }
                />
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="border-t border-border px-6 py-3 flex items-center justify-between text-xs text-content-muted flex-shrink-0">
          <span>
            Comparing seq {sequenceLabel(listA)} with seq {sequenceLabel(listB)}
          </span>
          <kbd className="px-1.5 py-0.5 bg-surface-tertiary rounded text-2xs font-mono">
            Esc to close
          </kbd>
        </div>
      </div>
    </div>
  )
}
