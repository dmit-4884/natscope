import Tooltip from '@/components/common/Tooltip'
import type { Framing } from '@/api/framing'
import { FRAMING_LABELS } from '@/components/mappings/framingLabels'
import type { MappingLookup } from '@/contexts/mappings'
import type { EncodingMode } from '@/stores/drafts/messageParts'
import { plural } from '@/utils/plural'

interface Props {
  encodingMode: EncodingMode
  isJsonMode: boolean
  messageType?: string | null
  mappedMessageType: string | null
  mappingLookup: MappingLookup
  /** The wrapper the mapping puts around the message. */
  framing?: Framing
  protoFieldCount?: number
  onModeChange: (mode: EncodingMode) => void
  onAddMapping: () => void
}

function autoReason(lookup: MappingLookup, mappedMessageType: string | null): string {
  if (lookup !== 'ready') return 'the subject mappings are not loaded yet'
  return mappedMessageType
    ? 'a proto mapping exists for this subject, so Protobuf is used'
    : 'no proto mapping for this subject, so raw JSON is used'
}

export function EncodingModeSelector({
  encodingMode,
  isJsonMode,
  messageType,
  mappedMessageType,
  mappingLookup,
  framing,
  protoFieldCount,
  onModeChange,
  onAddMapping,
}: Props) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <div className="inline-flex rounded-lg border border-border overflow-hidden text-xs">
          <button
            onClick={() => onModeChange('json')}
            className={`px-3 py-1.5 font-medium transition-colors ${
              isJsonMode ? 'bg-green-700 text-content-inverse' : 'bg-surface-primary text-content-secondary hover:bg-surface-secondary'
            }`}
          >
            JSON
          </button>
          <Tooltip content={!mappedMessageType && mappingLookup === 'ready' ? 'No proto mapping configured for this subject' : ''}>
            <button
              onClick={() => onModeChange(mappedMessageType ? 'proto' : 'auto')}
              disabled={!mappedMessageType}
              className={`px-3 py-1.5 font-medium transition-colors border-l border-border ${
                !isJsonMode && messageType
                  ? 'bg-accent text-content-inverse'
                  : !mappedMessageType
                    ? 'bg-surface-secondary text-gray-300 cursor-not-allowed'
                    : 'bg-surface-primary text-content-secondary hover:bg-surface-secondary'
              }`}
            >
              Protobuf
            </button>
          </Tooltip>
        </div>
        {encodingMode !== 'auto' && mappingLookup === 'ready' && (
          <button type="button" onClick={() => onModeChange('auto')} className="text-xs text-accent hover:text-accent-hover underline">
            Use the mapping
          </button>
        )}
        {encodingMode === 'auto' && (
          <span
            className="px-1.5 py-0.5 text-2xs font-medium uppercase tracking-wide text-content-tertiary bg-surface-tertiary rounded"
            title={`Mode resolved automatically: ${autoReason(mappingLookup, mappedMessageType)}. Click JSON or Protobuf to pin it.`}
            data-testid="encoding-auto-chip"
          >
            auto
          </span>
        )}
        {isJsonMode ? (
          <span className="text-xs text-content-tertiary">Sent as typed: JSON or plain text</span>
        ) : messageType ? (
          <span className="text-xs text-content-tertiary" data-testid="encoded-as">
            <span className="font-mono break-all">{messageType}</span>
            {framing && framing.kind !== 'none' && ` in ${FRAMING_LABELS[framing.kind]} framing`}
          </span>
        ) : null}
      </div>

      <div className="flex items-center gap-2">
        {!isJsonMode && protoFieldCount !== undefined && (
          <span className="text-xs text-accent-text">{plural(protoFieldCount, 'field')}</span>
        )}
        {!mappedMessageType && mappingLookup === 'ready' && (
          <button onClick={onAddMapping} className="text-xs text-accent hover:text-blue-800 underline">
            Add proto mapping
          </button>
        )}
      </div>
    </div>
  )
}
