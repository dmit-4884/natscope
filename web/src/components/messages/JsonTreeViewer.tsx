import { memo, useState, useCallback, useMemo, useRef, useEffect } from 'react'
import { CopyIcon } from '@/components/ui'
import Tooltip from '@/components/common/Tooltip'
import { formatBytes, formatCount } from '@/utils/formatters'
import { copyText } from '@/utils/clipboard'
import { ExactNumber, stringifyJson } from '@/utils/json'
import { formatJsonText } from '@/utils/jsonText'
import { plural } from '@/utils/plural'
import { useDebouncedValue } from '@/hooks/useDebouncedValue'
import { WindowedRows, type WindowedRowsHandle } from '../common/WindowedRows'
import { leafText, matchingRows, treeRows, type Expansion, type TreeRow } from './jsonTree'

interface JsonTreeViewerProps {
  data: unknown
  title?: string
  defaultExpanded?: boolean
  maxInitialDepth?: number
  searchable?: boolean
  initialHeight?: number
  jsonIndentSize?: number
  /** The JSON text `data` was parsed from. It is what Copy takes, because parsing drops repeated keys and moves numeric ones. */
  source?: string
  // Truncated-preview mode: payload is a fixed-size text snippet; body switches
  // to <pre>, tree controls go inert, amber Load-full CTA appears under header.
  truncated?: boolean
  truncatedFullSize?: number
  onLoadFull?: () => void
  loadingFull?: boolean
  loadFullError?: string | null
}

// Get value type for styling
const getValueType = (value: unknown): string => {
  if (value === null) return 'null'
  if (value === undefined) return 'undefined'
  if (Array.isArray(value)) return 'array'
  if (value instanceof ExactNumber) return 'number'
  return typeof value
}

// Value color classes (simple dark theme)
const valueColorClasses: Record<string, string> = {
  string: 'text-green-400',
  number: 'text-blue-400',
  boolean: 'text-yellow-400',
  null: 'text-content-on-dark',
  undefined: 'text-content-on-dark',
}

/** A longer string scrolls in a box of its own; one inline span of it thrashes the layout. */
const LONG_LEAF_CHARS = 50_000

let cachedTerm = ''
let cachedRegex: RegExp | null = null
const searchRegexFor = (term: string): RegExp => {
  if (term !== cachedTerm || !cachedRegex) {
    cachedTerm = term
    cachedRegex = new RegExp(`(${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi')
  }
  return cachedRegex
}

// Highlight matched text
const HighlightText: React.FC<{ text: string; searchTerm: string }> = ({ text, searchTerm }) => {
  if (!searchTerm) return <>{text}</>

  const parts = text.split(searchRegexFor(searchTerm))

  return (
    <>
      {parts.map((part, i) =>
        part.toLowerCase() === searchTerm.toLowerCase()
          ? <mark key={i} className="bg-yellow-400/30 rounded px-0.5">{part}</mark>
          : part
      )}
    </>
  )
}

interface TreeLineProps {
  row: TreeRow
  onToggle: (path: string) => void
  searchTerm: string
  /** The match the search stands on. */
  current: boolean
  showTypeLabels: boolean
  jsonIndentSize: number
}

/** Width of a space of the indentation. */
const SPACE_PX = 8
const ROW_HEIGHT_PX = 24

const TreeLine = memo(function TreeLine({ row, onToggle, searchTerm, current, showTypeLabels, jsonIndentSize }: TreeLineProps) {
  const { path, depth, key, value, children, isArray, isJsonString, expanded } = row
  const indentPx = jsonIndentSize * SPACE_PX
  const isBranch = children !== null
  const text = isBranch ? '' : leafText(value)
  const holds = (part: string) => searchTerm !== '' && part.toLowerCase().includes(searchTerm.toLowerCase())
  const keyMatches = key !== null && holds(String(key))
  const mark = current ? 'bg-yellow-500/50' : 'bg-yellow-500/20'

  const copyValue = () =>
    copyText(typeof value === 'object' && value !== null ? stringifyJson(value, jsonIndentSize) : String(value), 'Copied value')

  const size = isArray ? `Array (${children})` : `Object (${plural(children ?? 0, 'key')})`

  return (
    <div
      className={`relative flex flex-nowrap min-h-6 ${isBranch ? 'items-center' : 'items-start'}`}
      style={{ paddingLeft: depth * indentPx }}
    >
      {/* One guide line per level. */}
      <span
        aria-hidden="true"
        className="absolute inset-y-0 left-0"
        style={{
          width: depth * indentPx,
          background: `repeating-linear-gradient(to right, transparent 0 8px, #1f2937 8px 9px, transparent 9px ${indentPx}px)`,
        }}
      />
      {isBranch ? (
        <button
          type="button"
          onClick={() => onToggle(path)}
          aria-label={expanded ? 'Collapse' : 'Expand'}
          aria-expanded={expanded}
          className="w-4 h-4 shrink-0 flex items-center justify-center text-content-on-dark hover:text-gray-200 mr-1"
        >
          <svg className={`w-3 h-3 transition-transform ${expanded ? 'rotate-90' : ''}`} fill="currentColor" viewBox="0 0 20 20">
            <path d="M6 6L14 10L6 14V6Z" />
          </svg>
        </button>
      ) : (
        <span className="w-4 mr-1 shrink-0" />
      )}

      {key !== null && (
        <>
          <button
            type="button"
            onClick={() => copyText(path, `Copied path: ${path}`)}
            className={`cursor-pointer hover:bg-gray-700 px-1 rounded text-gray-200 text-left ${
              isBranch ? 'whitespace-nowrap' : 'shrink-0 max-w-[60%] break-all'
            } ${keyMatches ? mark : ''}`}
            title="Click to copy path"
          >
            <HighlightText text={String(key)} searchTerm={searchTerm} />
          </button>
          <span className="text-content-on-dark mx-1 shrink-0">:</span>
        </>
      )}

      {isBranch ? (
        <>
          {showTypeLabels && (
            <button
              type="button"
              onClick={copyValue}
              className={`${isJsonString ? 'text-orange-400' : 'text-content-on-dark'} text-xs whitespace-nowrap cursor-pointer hover:bg-gray-700 px-1 rounded`}
              title="Click to copy value"
            >
              {isJsonString ? `JSON string — ${size}` : size}
            </button>
          )}
          {!expanded && <span className="text-content-on-dark ml-2 text-xs">{isArray ? '[...]' : '{...}'}</span>}
        </>
      ) : (
        <button
          type="button"
          onClick={copyValue}
          className={`cursor-pointer hover:bg-gray-700 px-1 rounded break-all text-left min-w-[4rem] ${valueColorClasses[getValueType(value)] ?? 'text-content-on-dark'} ${
            text.length > LONG_LEAF_CHARS ? 'max-h-64 w-full overflow-auto scrollbar-dark whitespace-pre-wrap' : ''
          } ${holds(text) ? mark : ''}`}
          title={text.length > LONG_LEAF_CHARS ? `${formatCount(text.length)} chars — click to copy full value` : 'Click to copy value'}
        >
          {text.length > LONG_LEAF_CHARS ? text : <HighlightText text={text} searchTerm={searchTerm} />}
        </button>
      )}
    </div>
  )
})

const JsonTreeViewer = memo(function JsonTreeViewer({
  data,
  title,
  defaultExpanded = true,
  maxInitialDepth = 10,
  searchable = true,
  initialHeight = 384,
  jsonIndentSize = 2,
  source,
  truncated = false,
  truncatedFullSize,
  onLoadFull,
  loadingFull = false,
  loadFullError,
}: JsonTreeViewerProps) {
  // String data → truncated text preview; tree controls render disabled (not
  // hidden) since they need a parsed object.
  const isStringPreview = truncated && typeof data === 'string'
  const [searchTerm, setSearchTerm] = useState('')
  const initialExpansion = (): Expansion => ({ depth: defaultExpanded ? maxInitialDepth : 0, toggled: new Set() })
  const [expansion, setExpansion] = useState(initialExpansion)
  const [expandedFor, setExpandedFor] = useState({ data, defaultExpanded, maxInitialDepth })
  if (expandedFor.data !== data || expandedFor.defaultExpanded !== defaultExpanded || expandedFor.maxInitialDepth !== maxInitialDepth) {
    setExpandedFor({ data, defaultExpanded, maxInitialDepth })
    setExpansion(initialExpansion())
  }
  const nested = useMemo(() => ({ data, cache: new Map<string, object | null>() }), [data]).cache
  const rows = useMemo(() => (isStringPreview ? [] : treeRows(data, expansion, nested)), [data, isStringPreview, expansion, nested])
  const [contentHeight, setContentHeight] = useState(initialHeight)
  const [showTypeLabels, setShowTypeLabels] = useState(true)
  const isDraggingResize = useRef(false)
  const dragStartY = useRef(0)
  const dragStartH = useRef(0)

  const searchInputRef = useRef<HTMLInputElement>(null)

  // Vertical resize drag
  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      if (!isDraggingResize.current) return
      const delta = e.clientY - dragStartY.current
      setContentHeight(Math.max(128, dragStartH.current + delta))
    }
    const handleMouseUp = () => {
      if (isDraggingResize.current) {
        isDraggingResize.current = false
        document.body.style.cursor = ''
        document.body.style.userSelect = ''
      }
    }
    document.addEventListener('mousemove', handleMouseMove)
    document.addEventListener('mouseup', handleMouseUp)
    return () => {
      document.removeEventListener('mousemove', handleMouseMove)
      document.removeEventListener('mouseup', handleMouseUp)
    }
  }, [])

  const handleResizeStart = useCallback((e: React.MouseEvent) => {
    e.preventDefault()
    isDraggingResize.current = true
    dragStartY.current = e.clientY
    dragStartH.current = contentHeight
    document.body.style.cursor = 'row-resize'
    document.body.style.userSelect = 'none'
  }, [contentHeight])

  const toggleExpand = useCallback((path: string) => {
    setExpansion(({ depth, toggled }) => {
      const next = new Set(toggled)
      if (!next.delete(path)) next.add(path)
      return { depth, toggled: next }
    })
  }, [])
  const expandAll = useCallback(() => setExpansion({ depth: Infinity, toggled: new Set() }), [])
  const collapseAll = useCallback(() => setExpansion({ depth: 0, toggled: new Set() }), [])

  // Copy entire JSON
  const copyAll = useCallback(() => {
    const text = source === undefined ? stringifyJson(data, jsonIndentSize) : (formatJsonText(source, jsonIndentSize) ?? source)
    void copyText(text, `Copied the JSON, ${formatBytes(new Blob([text]).size)}`)
  }, [data, source, jsonIndentSize])

  const debouncedSearch = useDebouncedValue(searchTerm, 250)

  useEffect(() => {
    if (debouncedSearch) {
      expandAll()
    }
  }, [debouncedSearch, expandAll])

  const matches = useMemo(() => matchingRows(rows, debouncedSearch), [rows, debouncedSearch])
  const [position, setPosition] = useState({ term: '', at: 0 })
  const at = position.term === debouncedSearch ? Math.min(position.at, Math.max(0, matches.length - 1)) : 0
  const currentRow = matches[at]
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null)
  const rowsRef = useRef<WindowedRowsHandle>(null)
  useEffect(() => {
    if (currentRow !== undefined) rowsRef.current?.scrollToRow(currentRow)
  }, [currentRow])
  const step = (by: number) => {
    if (matches.length > 0) setPosition({ term: debouncedSearch, at: (at + by + matches.length) % matches.length })
  }

  return (
    <div className="bg-surface-inverse rounded-lg border border-gray-800">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 px-3 py-2 bg-gray-800/50 border-b border-gray-800">
        <div className="flex min-w-0 items-center gap-2">
          {title && <span className="truncate font-medium text-sm text-content-on-dark">{title}</span>}
        </div>

        <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-x-2 gap-y-1">
          {searchable && (
            <div className="relative">
              <Tooltip content={isStringPreview ? 'Search disabled in preview — load full payload' : ''}>
                <input
                  ref={searchInputRef}
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key !== 'Enter') return
                    e.preventDefault()
                    step(e.shiftKey ? -1 : 1)
                  }}
                  aria-label="Search the payload; Enter goes to the next match"
                  placeholder="Search..."
                  disabled={isStringPreview}
                  className="w-32 pl-2 pr-12 py-1 text-xs bg-gray-800 border border-gray-700 rounded text-gray-300 placeholder-content-on-dark focus:outline-none focus:border-gray-600 disabled:opacity-50 disabled:cursor-not-allowed"
                />
              </Tooltip>
              {searchTerm && !isStringPreview && (
                <span data-testid="json-matches" className="absolute right-2 top-1/2 -translate-y-1/2 text-xs text-content-on-dark">
                  {matches.length > 0 ? `${at + 1}/${matches.length}` : '0'}
                </span>
              )}
            </div>
          )}

          <Tooltip content={isStringPreview ? 'Available after loading full payload' : (showTypeLabels ? 'Hide type annotations' : 'Show type annotations')}>
            <button
              onClick={() => setShowTypeLabels(prev => !prev)}
              disabled={isStringPreview}
              className={`p-1 rounded transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${showTypeLabels ? 'text-content-on-dark hover:text-gray-300' : 'text-blue-400 bg-blue-400/10'}`}
              aria-label={isStringPreview ? 'Available after loading full payload' : (showTypeLabels ? 'Hide type annotations' : 'Show type annotations')}
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 7h.01M7 3h5c.512 0 1.024.195 1.414.586l7 7a2 2 0 010 2.828l-7 7a2 2 0 01-2.828 0l-7-7A2 2 0 013 12V7a4 4 0 014-4z" />
              </svg>
            </button>
          </Tooltip>

          <Tooltip content={isStringPreview ? 'Available after loading full payload' : 'Expand all'}>
            <button
              onClick={expandAll}
              disabled={isStringPreview}
              className="p-1 text-content-on-dark hover:text-gray-300 rounded disabled:opacity-50 disabled:cursor-not-allowed"
              aria-label={isStringPreview ? 'Available after loading full payload' : 'Expand all'}
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 8V4m0 0h4M4 4l5 5m11-1V4m0 0h-4m4 0l-5 5M4 16v4m0 0h4m-4 0l5-5m11 5l-5-5m5 5v-4m0 4h-4" />
              </svg>
            </button>
          </Tooltip>

          <Tooltip content={isStringPreview ? 'Available after loading full payload' : 'Collapse all'}>
            <button
              onClick={collapseAll}
              disabled={isStringPreview}
              className="p-1 text-content-on-dark hover:text-gray-300 rounded disabled:opacity-50 disabled:cursor-not-allowed"
              aria-label={isStringPreview ? 'Available after loading full payload' : 'Collapse all'}
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M20 12H4" />
              </svg>
            </button>
          </Tooltip>

          <Tooltip content={isStringPreview ? 'Copy preview text' : 'Copy JSON'}>
            <button
              onClick={() => isStringPreview
                ? copyText(data as string, 'Copied preview')
                : copyAll()}
              className="p-1 text-content-on-dark hover:text-gray-300 rounded"
              aria-label={isStringPreview ? 'Copy preview text' : 'Copy JSON'}
            >
              <CopyIcon className="w-4 h-4" />
            </button>
          </Tooltip>
        </div>
      </div>

      {/* Truncated CTA — between header and content so the warning sits next to the preview. */}
      {truncated && (
        <div className="flex items-start justify-between gap-3 border-b border-gray-800 bg-amber-500/10 px-3 py-2">
          <div className="min-w-0 text-xs">
            <p className="font-medium text-amber-200">
              Truncated preview — only the start of the payload is shown
            </p>
            <p className="mt-0.5 text-amber-200/70">
              Full payload:{' '}
              <span className="font-mono font-medium">
                {truncatedFullSize ? formatBytes(truncatedFullSize) : '—'}
              </span>
              . Click to fetch the complete message and its decoded view.
            </p>
            {loadFullError && (
              <p className="mt-1 text-red-400" title={loadFullError}>
                Load failed: {loadFullError}
              </p>
            )}
          </div>
          {onLoadFull && (
            <button
              type="button"
              onClick={onLoadFull}
              disabled={loadingFull}
              className="shrink-0 inline-flex items-center gap-1.5 rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-content-inverse shadow-sm transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50"
            >
              {loadingFull ? (
                <>
                  <svg className="w-3 h-3 animate-spin" fill="none" viewBox="0 0 24 24">
                    <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" className="opacity-25" />
                    <path fill="currentColor" className="opacity-75" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
                  </svg>
                  Loading…
                </>
              ) : (
                <>
                  <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v2a2 2 0 002 2h12a2 2 0 002-2v-2M7 10l5 5m0 0l5-5m-5 5V3" />
                  </svg>
                  Load full payload
                </>
              )}
            </button>
          )}
        </div>
      )}

      {/* Body — tree for structured data, <pre> for the truncate preview snippet. */}
      <div
        ref={setScroller}
        className="p-3 font-mono text-sm overflow-auto scrollbar-dark"
        style={{ height: contentHeight }}
      >
        {isStringPreview ? (
          <pre className="whitespace-pre text-gray-200 leading-relaxed">{data as string}</pre>
        ) : (
          <WindowedRows
            count={rows.length}
            scroller={scroller}
            rowHeight={ROW_HEIGHT_PX}
            measured
            handle={rowsRef}
            renderRow={(index) => (
              <TreeLine
                row={rows[index]}
                onToggle={toggleExpand}
                searchTerm={debouncedSearch}
                current={index === currentRow}
                showTypeLabels={showTypeLabels}
                jsonIndentSize={jsonIndentSize}
              />
            )}
          />
        )}
      </div>

      {/* Resize handle */}
      <div
        className="h-1.5 cursor-row-resize flex items-center justify-center group hover:bg-gray-700 transition-colors rounded-b-lg"
        onMouseDown={handleResizeStart}
      >
        <div className="w-8 h-0.5 rounded-full bg-gray-700 group-hover:bg-gray-500 transition-colors" />
      </div>
    </div>
  )
})

export default JsonTreeViewer
