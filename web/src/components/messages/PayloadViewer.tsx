import { memo, useMemo, useState, type ReactNode } from 'react'
import { getErrorMessage } from '@/api/errors'
import { Button, Tabs, tabPanelProps } from '@/components/ui'
import { copyText } from '@/utils/clipboard'
import { formatBytes } from '@/utils/formatters'
import { toast } from '@/utils/toast'
import { WindowedRows } from '../common/WindowedRows'
import JsonTreeViewer from './JsonTreeViewer'
import { LongText } from './LongText'
import { exactText, hexDump, hexLine, hexLineCount, isReadable, toBytes } from './payloadBytes'
import { WireView } from './WireView'

type ViewMode = 'decoded' | 'json' | 'raw' | 'hex' | 'wire'

interface PayloadViewerProps {
  /** The payload in base64, or its beginning when `truncated`. */
  rawData: string
  /** What the payload belongs to: the picked tab stays while this does. Without it every payload is another one. */
  payloadId?: string
  /** The JSON of a decoded Protobuf message, any value of it; undefined when nothing decoded. */
  decodedData?: unknown
  /** The parsed payload; undefined when it is no JSON. */
  jsonData?: unknown
  /** The server recognized JSON, which its beginning does not parse as. */
  isJson?: boolean
  headers?: Record<string, string | string[]>
  defaultMode?: ViewMode
  /** Shows the Decoded tab as loading. */
  isDecoding?: boolean
  jsonIndentSize?: number
  truncated?: boolean
  truncatedFullSize?: number
  onLoadFull?: () => void
  loadingFull?: boolean
  loadFullError?: string | null
  /** Reads the rest of a truncated payload, in base64. Without it only the beginning can be copied. */
  readWhole?: () => Promise<string | null>
}

const HEX_LINE_HEIGHT_PX = 16

function Block({ title, copyLabel, onCopy, children }: { title: string; copyLabel: string; onCopy?: () => Promise<void>; children: ReactNode }) {
  const [copying, setCopying] = useState(false)
  return (
    <div>
      <div className="flex items-center justify-between gap-2 mb-2">
        <h3 className="text-sm font-medium text-gray-700">{title}</h3>
        {onCopy && (
          <Button
            size="sm"
            variant="ghost"
            loading={copying}
            onClick={() => {
              setCopying(true)
              void onCopy().finally(() => setCopying(false))
            }}
          >
            {copyLabel}
          </Button>
        )}
      </div>
      {children}
    </div>
  )
}

const PayloadViewer = memo(function PayloadViewer({
  rawData,
  payloadId = rawData,
  decodedData,
  jsonData,
  isJson = false,
  headers,
  defaultMode,
  isDecoding = false,
  jsonIndentSize = 2,
  truncated = false,
  truncatedFullSize,
  onLoadFull,
  loadingFull = false,
  loadFullError,
  readWhole,
}: PayloadViewerProps) {
  const isDecoded = decodedData !== undefined
  const [picked, setPicked] = useState<{ payloadId: string; mode: ViewMode } | null>(null)

  const bytes = useMemo(() => toBytes(rawData), [rawData])
  const text = useMemo(() => bytes && exactText(bytes, truncated), [bytes, truncated])
  const isText = text !== null && isReadable(text)
  const lossyText = useMemo(() => (text === null && bytes ? new TextDecoder().decode(bytes) : ''), [text, bytes])
  const [hexScroller, setHexScroller] = useState<HTMLDivElement | null>(null)

  /** The beginning of a JSON payload is a text to read, though it does not parse. */
  const jsonPreview = isJson && truncated && jsonData === undefined ? (text ?? undefined) : undefined
  const hasJson = jsonData !== undefined || jsonPreview !== undefined

  const modes: { mode: ViewMode; label: string; available: boolean; loading?: boolean }[] = [
    { mode: 'decoded', label: 'Decoded', available: isDecoded || isDecoding, loading: isDecoding },
    { mode: 'json', label: 'JSON', available: hasJson && !isDecoded },
    { mode: 'raw', label: 'Raw', available: true },
    { mode: 'hex', label: 'Hex', available: bytes !== null },
    // Letters parse as fields too, but no producer meant them so.
    { mode: 'wire', label: 'Wire', available: bytes !== null && bytes.length > 0 && !hasJson && (isDecoded || !isText) },
  ]
  const available = modes.filter((m) => m.available)
  const wanted = (picked?.payloadId === payloadId ? picked.mode : defaultMode) ?? available[0].mode
  // A mode can name a tab this payload does not have.
  const shownMode = available.some((m) => m.mode === wanted) ? wanted : available[0].mode

  const isCutForGood = truncated && !readWhole
  const copyLabel = isCutForGood ? `Copy the first ${formatBytes(bytes?.length ?? 0)}` : 'Copy'

  /** Copies the whole payload, also when the page has only its beginning. */
  const copy = async (what: string, toText: (base64: string) => string | null) => {
    try {
      const base64 = truncated && readWhole ? await readWhole() : rawData
      const copied = base64 === null ? null : toText(base64)
      if (copied === null) toast.error(`The payload is not text as a whole, so it was not copied as ${what}. Copy Base64 or Hex.`)
      else await copyText(copied, `Copied ${isCutForGood ? 'the beginning as ' : ''}${what}, ${formatBytes(toBytes(base64!)?.length ?? 0)} of payload`)
    } catch (error) {
      toast.error(`Nothing was copied, because the payload did not load: ${getErrorMessage(error)}`)
    }
  }

  const base64Block = (
    <Block title="Base64" copyLabel={copyLabel} onCopy={() => copy('Base64', (base64) => base64)}>
      <LongText text={rawData} label="Base64" />
    </Block>
  )
  const textBlock = bytes && (
    <Block
      title={text === null ? 'Not text' : `Text, UTF-8 (${formatBytes(bytes.length)})`}
      copyLabel={copyLabel}
      onCopy={text === null ? undefined : () => copy('text', (base64) => exactText(toBytes(base64) ?? new Uint8Array(), isCutForGood))}
    >
      {text === null && (
        <p className="mb-2 text-xs text-content-tertiary">
          Bytes that are no UTF-8 show as &#xFFFD; here, so this text cannot be copied. Copy Base64 or Hex for the payload itself.
        </p>
      )}
      <LongText text={text ?? lossyText} label="Text" />
    </Block>
  )

  return (
    <div className="flex flex-col h-full">
      <Tabs
        variant="underline"
        label="Payload view"
        idPrefix="payload"
        className="bg-surface-primary sticky top-0 z-10"
        value={shownMode}
        onChange={(mode) => setPicked({ payloadId, mode: mode as ViewMode })}
        tabs={available.map(({ mode, label, loading }) => ({
          value: mode,
          label,
          trailing: loading ? (
            <span className="inline-block w-3 h-3 border-2 border-border-focus border-t-transparent rounded-full animate-spin" />
          ) : undefined,
        }))}
      />

      <div {...tabPanelProps('payload', shownMode)} className="flex-1 overflow-auto p-4 bg-surface-secondary">
        {shownMode === 'decoded' &&
          (isDecoding ? (
            <div className="flex items-center justify-center h-32">
              <div className="text-center reveal-after-delay">
                <div className="inline-block w-6 h-6 border-2 border-border-focus border-t-transparent rounded-full animate-spin" />
                <p className="mt-2 text-sm text-content-tertiary">Decoding...</p>
              </div>
            </div>
          ) : (
            <JsonTreeViewer
              data={decodedData}
              title={truncated && typeof decodedData === 'string' ? 'Decoded Protobuf (preview)' : 'Decoded Protobuf'}
              jsonIndentSize={jsonIndentSize}
              truncated={truncated && typeof decodedData === 'string'}
              truncatedFullSize={truncatedFullSize}
              onLoadFull={onLoadFull}
              loadingFull={loadingFull}
              loadFullError={loadFullError}
            />
          ))}

        {shownMode === 'json' && (
          <JsonTreeViewer
            data={jsonPreview ?? jsonData}
            source={jsonPreview === undefined ? (text ?? undefined) : undefined}
            title={jsonPreview === undefined ? 'JSON Data' : 'JSON Data (preview)'}
            jsonIndentSize={jsonIndentSize}
            truncated={jsonPreview !== undefined}
            truncatedFullSize={truncatedFullSize}
            onLoadFull={onLoadFull}
            loadingFull={loadingFull}
            loadFullError={loadFullError}
          />
        )}

        {shownMode === 'raw' && (
          <div className="space-y-4">
            {bytes?.length === 0 && <p className="text-sm text-content-secondary">The payload is empty.</p>}
            {bytes?.length !== 0 && (isText ? <>{textBlock}{base64Block}</> : <>{base64Block}{textBlock}</>)}
          </div>
        )}

        {shownMode === 'hex' && bytes && (
          <Block
            title={`Hex Dump (${formatBytes(bytes.length)})`}
            copyLabel={copyLabel}
            onCopy={() => copy('a hex dump', (base64) => hexDump(toBytes(base64) ?? new Uint8Array()))}
          >
            <div
              ref={setHexScroller}
              tabIndex={0}
              role="region"
              aria-label="Hex dump"
              className="bg-surface-primary p-3 rounded border font-mono text-xs text-gray-700 overflow-auto max-h-96"
            >
              <WindowedRows
                count={hexLineCount(bytes)}
                scroller={hexScroller}
                rowHeight={HEX_LINE_HEIGHT_PX}
                renderRow={(line) => <div className="whitespace-pre hover:bg-surface-secondary">{hexLine(bytes, line)}</div>}
              />
            </div>
          </Block>
        )}

        {shownMode === 'wire' && bytes && <WireView dataBase64={rawData} totalBytes={bytes.length} />}

        {headers && Object.keys(headers).length > 0 && (
          <div className="mt-4">
            <h3 className="text-sm font-medium text-gray-700 mb-2">Headers</h3>
            <JsonTreeViewer data={headers} defaultExpanded searchable={false} initialHeight={128} jsonIndentSize={jsonIndentSize} />
          </div>
        )}
      </div>
    </div>
  )
})

export default PayloadViewer
