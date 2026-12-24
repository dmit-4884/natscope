import { memo, useState, useMemo } from 'react'
import { Tabs, tabPanelProps } from '@/components/ui'
import { copyText } from '@/utils/clipboard'
import { decodeBase64ToBytes } from '@/utils/base64'
import { formatBytes } from '@/utils/formatters'
import { WindowedRows } from '../common/WindowedRows'
import JsonTreeViewer from './JsonTreeViewer'
import { WireView } from './WireView'

type ViewMode = 'decoded' | 'json' | 'raw' | 'hex' | 'wire'

interface PayloadViewerProps {
  rawData: string  // base64 encoded data
  decodedData?: unknown  // protobuf decoded data
  jsonData?: unknown
  headers?: Record<string, string | string[]>
  defaultMode?: ViewMode
  onModeChange?: (mode: ViewMode) => void
  isDecoding?: boolean  // show loading state for decoded tab
  jsonIndentSize?: number  // indent size for JSON display (default 2)
  // Truncate-CTA: render "load full payload" inline above the data view, next
  // to the partial payload.
  truncated?: boolean
  truncatedFullSize?: number
  onLoadFull?: () => void
  loadingFull?: boolean
  loadFullError?: string | null
}

// Helper to decode base64 to raw bytes (for hex view)
const decodeBase64 = (base64: string): Uint8Array | null => {
  try {
    return decodeBase64ToBytes(base64)
  } catch {
    return null
  }
}

const HEX_BYTES_PER_LINE = 16
const HEX_LINE_HEIGHT_PX = 16

/** One line of the hex dump: offset, bytes in hex, bytes as ASCII. */
function hexLine(bytes: Uint8Array, line: number): string {
  const start = line * HEX_BYTES_PER_LINE
  const chunk = bytes.subarray(start, start + HEX_BYTES_PER_LINE)
  const hexParts = Array.from({ length: HEX_BYTES_PER_LINE }, (_, i) => (i < chunk.length ? chunk[i].toString(16).padStart(2, '0') : '  '))
  hexParts.splice(8, 0, ' ') // Extra space in middle
  const ascii = Array.from(chunk, (byte) => (byte >= 32 && byte <= 126 ? String.fromCharCode(byte) : '.')).join('')
  return `${start.toString(16).padStart(8, '0')}  ${hexParts.join(' ')}  |${ascii.padEnd(HEX_BYTES_PER_LINE, ' ')}|`
}

const hexDump = (bytes: Uint8Array, lines: number) => Array.from({ length: lines }, (_, line) => hexLine(bytes, line)).join('\n')

const PayloadViewer = memo(function PayloadViewer({
  rawData,
  decodedData,
  jsonData,
  headers,
  defaultMode,
  onModeChange,
  isDecoding = false,
  jsonIndentSize = 2,
  truncated = false,
  truncatedFullSize,
  onLoadFull,
  loadingFull = false,
  loadFullError,
}: PayloadViewerProps) {
  // Determine initial mode
  const initialMode = defaultMode || (decodedData ? 'decoded' : (jsonData ? 'json' : 'raw'))
  const [picked, setPicked] = useState<{ rawData: string; mode: ViewMode } | null>(null)
  const viewMode = picked?.rawData === rawData ? picked.mode : initialMode

  // Notify parent of mode changes
  const handleModeChange = (mode: ViewMode) => {
    setPicked({ rawData, mode })
    onModeChange?.(mode)
  }

  // Decode bytes for hex view
  const bytes = useMemo(() => decodeBase64(rawData), [rawData])

  const hexLines = Math.ceil((bytes?.length ?? 0) / HEX_BYTES_PER_LINE)
  const [hexScroller, setHexScroller] = useState<HTMLDivElement | null>(null)

  const rawText = useMemo(
    () => (bytes ? new TextDecoder('utf-8', { fatal: false }).decode(bytes) : ''),
    [bytes],
  )

  // Available modes: JSON tab only for raw JSON; Decoded tab when decoding or
  // have decoded data.
  const allModes: { mode: ViewMode; label: string; available: boolean; loading?: boolean }[] = [
    { mode: 'decoded' as const, label: 'Decoded', available: !!decodedData || isDecoding, loading: isDecoding },
    { mode: 'json' as const, label: 'JSON', available: !!jsonData && !decodedData },
    { mode: 'raw' as const, label: 'Raw', available: true },
    { mode: 'hex' as const, label: 'Hex', available: !!bytes },
    { mode: 'wire' as const, label: 'Wire', available: !!bytes && bytes.length > 0 && !jsonData },
  ]
  const availableModes = allModes.filter(m => m.available)
  // A mode can name a tab this payload does not have, such as JSON for a preview cut in the middle.
  const shownMode = availableModes.some((m) => m.mode === viewMode) ? viewMode : availableModes[0].mode

  // Get current data for display
  const currentData = decodedData || jsonData

  return (
    <div className="flex flex-col h-full">
      {/* View Mode Tabs */}
      <Tabs
        variant="underline"
        label="Payload view"
        idPrefix="payload"
        className="bg-surface-primary sticky top-0 z-10"
        value={shownMode}
        onChange={(mode) => handleModeChange(mode as ViewMode)}
        tabs={availableModes.map(({ mode, label, loading }) => ({
          value: mode,
          label,
          trailing: loading ? (
            <span className="inline-block w-3 h-3 border-2 border-border-focus border-t-transparent rounded-full animate-spin" />
          ) : undefined,
        }))}
      />

      {/* Content */}
      <div {...tabPanelProps('payload', shownMode)} className="flex-1 overflow-auto p-4 bg-surface-secondary">
        {/* Decoded View — JsonTreeViewer owns the truncated-preview UX; PayloadViewer stays a thin tab router. */}
        {shownMode === 'decoded' && (
          isDecoding ? (
            <div className="flex items-center justify-center h-32">
              <div className="text-center reveal-after-delay">
                <div className="inline-block w-6 h-6 border-2 border-border-focus border-t-transparent rounded-full animate-spin" />
                <p className="mt-2 text-sm text-content-tertiary">Decoding...</p>
              </div>
            </div>
          ) : decodedData ? (
            <JsonTreeViewer
              data={decodedData}
              title={typeof decodedData === 'string' ? 'Decoded Protobuf (preview)' : 'Decoded Protobuf'}
              searchable
              jsonIndentSize={jsonIndentSize}
              truncated={truncated}
              truncatedFullSize={truncatedFullSize}
              onLoadFull={onLoadFull}
              loadingFull={loadingFull}
              loadFullError={loadFullError}
            />
          ) : null
        )}

        {/* JSON View */}
        {shownMode === 'json' && currentData ? (
          <JsonTreeViewer data={currentData} title="JSON Data" searchable jsonIndentSize={jsonIndentSize} />
        ) : null}

        {/* Raw View */}
        {shownMode === 'raw' && (
          <div className="space-y-4">
            <div>
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-sm font-medium text-gray-700">Base64</h3>
                <button
                  onClick={() => copyText(rawData)}
                  className="text-xs text-accent hover:text-accent-text"
                >
                  Copy
                </button>
              </div>
              <div className="bg-surface-primary p-3 rounded border font-mono text-xs break-all max-h-64 overflow-auto">
                {rawData}
              </div>
            </div>

            {bytes && (
              <div>
                <div className="flex items-center justify-between mb-2">
                  <h3 className="text-sm font-medium text-gray-700">
                    Decoded UTF-8 ({formatBytes(bytes.length)})
                  </h3>
                  <button
                    onClick={() => copyText(rawText)}
                    className="text-xs text-accent hover:text-accent-text"
                  >
                    Copy
                  </button>
                </div>
                <div className="bg-surface-primary p-3 rounded border font-mono text-xs break-all max-h-64 overflow-auto whitespace-pre-wrap">
                  {rawText}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Hex View */}
        {shownMode === 'hex' && bytes && (
          <div>
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-sm font-medium text-gray-700">
                Hex Dump ({formatBytes(bytes.length)})
              </h3>
              <button
                onClick={() => copyText(hexDump(bytes, hexLines))}
                className="text-xs text-accent hover:text-accent-text"
              >
                Copy
              </button>
            </div>
            <div
              ref={setHexScroller}
              tabIndex={0}
              role="region"
              aria-label="Hex dump"
              className="bg-surface-primary p-3 rounded border font-mono text-xs text-gray-700 overflow-auto max-h-96"
            >
              <WindowedRows
                count={hexLines}
                scroller={hexScroller}
                rowHeight={HEX_LINE_HEIGHT_PX}
                renderRow={(line) => <div className="whitespace-pre hover:bg-surface-secondary">{hexLine(bytes, line)}</div>}
              />
            </div>
          </div>
        )}

        {shownMode === 'wire' && bytes && <WireView dataBase64={rawData} totalBytes={bytes.length} />}

        {/* Headers */}
        {headers && Object.keys(headers).length > 0 && (
          <div className="mt-4">
            <h3 className="text-sm font-medium text-gray-700 mb-2">Headers</h3>
            <JsonTreeViewer data={headers} defaultExpanded searchable={false} initialHeight={128} />
          </div>
        )}
      </div>
    </div>
  )
})

export default PayloadViewer
