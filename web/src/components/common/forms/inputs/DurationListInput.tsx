import { Button, CloseIcon, DurationField, PlusIcon } from '@/components/ui'
import Tooltip from '@/components/common/Tooltip'
import { useRowKeys } from '@/hooks/useRowKeys'

interface Props {
  /** Names the fields: "Backoff 1", "Backoff 2". */
  label: string
  /** Nanoseconds. */
  value: number[] | undefined
  onChange: (next: number[]) => void
}

const NEW_ROW_NS = 1_000_000_000

export function DurationListInput({ label, value = [], onChange }: Props) {
  const rowKeys = useRowKeys(value.length)

  return (
    <div className="space-y-2">
      {value.map((ns, i) => (
        <div key={rowKeys.keys[i]} data-row className="flex gap-2">
          <div className="flex-1">
            <DurationField
              aria-label={`${label} ${i + 1}`}
              required
              value={ns}
              onChange={(next) => onChange(value.map((old, index) => (index === i ? next : old)))}
            />
          </div>
          <Tooltip content="Remove">
            <Button
              variant="ghost"
              size="sm"
              aria-label={`Remove ${label} ${i + 1}`}
              onClick={() => {
                rowKeys.registerRemove(i)
                onChange(value.filter((_, index) => index !== i))
              }}
            >
              <CloseIcon className="w-4 h-4" />
            </Button>
          </Tooltip>
        </div>
      ))}
      <Button
        variant="ghost"
        size="sm"
        data-repeatable
        onClick={() => {
          rowKeys.registerAdd()
          onChange([...value, value[value.length - 1] ?? NEW_ROW_NS])
        }}
      >
        <PlusIcon className="w-4 h-4 mr-1" />
        Add
      </Button>
    </div>
  )
}
