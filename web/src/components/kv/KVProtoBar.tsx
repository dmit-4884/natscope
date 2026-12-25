import { Button } from '@/components/ui'
import { DecodedType } from '@/components/proto/DecodedType'
import { useCreateMapping } from '@/contexts/mappings'
import { toast } from '@/utils/toast'
import type { KVProtoTarget } from './useKVProtoTarget'

interface Props {
  bucket: string
  target: KVProtoTarget
  showRaw: boolean
  onToggleRaw: () => void
}

export function KVProtoBar({ bucket, target, showRaw, onToggleRaw }: Props) {
  const { mutate: createMapping, isPending } = useCreateMapping()
  const pattern = `$KV.${bucket}.>`

  const saveMapping = () =>
    createMapping(
      { pattern, messageType: target.messageType, sourceId: target.sourceId, framing: target.framing },
      { onSuccess: () => toast.success(`Mapped ${pattern} to ${target.messageType}`) },
    )

  return (
    <div className="flex items-center justify-between gap-2 px-4 py-2 border-b bg-surface-secondary" data-testid="kv-proto">
      <div className="flex items-center gap-2 min-w-0 text-xs text-content-tertiary">
        <span className="font-medium">Protobuf</span>
        <DecodedType
          type={target.messageType}
          pattern={target.pattern}
          detectedFor={target.pattern ? undefined : 'key'}
          detectedTestId="kv-decoded-auto"
        />
      </div>
      <div className="flex items-center gap-2 flex-none">
        {!target.pattern && (
          <Button size="sm" variant="secondary" loading={isPending} onClick={saveMapping} data-testid="kv-save-mapping">
            Save as mapping
          </Button>
        )}
        <Button size="sm" variant="ghost" aria-pressed={showRaw} onClick={onToggleRaw} data-testid="kv-raw-toggle">
          {showRaw ? 'Edit JSON' : 'Raw bytes'}
        </Button>
      </div>
    </div>
  )
}
