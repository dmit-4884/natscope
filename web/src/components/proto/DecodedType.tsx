import Tooltip from '@/components/common/Tooltip'
import { Badge } from '@/components/ui'

interface Props {
  type: string
  /** The pattern of the mapping that names the type. */
  pattern?: string
  /** What Natscope found the type for by itself, as no mapping names one. */
  detectedFor?: 'key' | 'subject'
  detectedTestId: string
}

/** The Protobuf type a payload is decoded as, and where Natscope has it from. */
export function DecodedType({ type, pattern, detectedFor, detectedTestId }: Props) {
  return (
    <>
      <span className="font-mono text-sm text-accent bg-accent-light px-2 py-0.5 rounded truncate">{type}</span>
      {pattern && (
        <span className="text-xs text-content-tertiary truncate" title={pattern} data-testid="decoded-via">
          via {pattern}
        </span>
      )}
      {detectedFor && (
        <Tooltip content={`No mapping matches this ${detectedFor}. This type decodes every byte and scores higher than any other.`}>
          <Badge variant="primary" shape="pill" data-testid={detectedTestId}>
            Auto-detected
          </Badge>
        </Tooltip>
      )}
    </>
  )
}
