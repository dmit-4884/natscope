import { useId, type ClipboardEvent } from 'react'
import { useRowKeys } from '@/hooks/useRowKeys'
import { Badge, CloseIcon, DurationField, Input, Int64Field, LockClosedIcon, Select } from '@/components/ui'
import type { StreamConsumerLimits, StreamPlacement, StreamRePublish, StreamSource, SubjectTransform } from '@/types/nats'
import { INT32_MAX, type Int } from '@/utils/numbers'
import { subjectRowError } from '@/components/streams/config/streamConfigUtils'
import { ConsumerLimitsEditor } from './editors/ConsumerLimitsEditor'
import { PlacementEditor } from './editors/PlacementEditor'
import { RePublishEditor } from './editors/RePublishEditor'
import { StreamSourceEditor } from './editors/StreamSourceEditor'
import { StreamSourcesArrayEditor } from './editors/StreamSourcesArrayEditor'
import { SubjectTransformEditor } from './editors/SubjectTransformEditor'
import { fallbackOf, optionsFor, type FieldDef } from './fields'
import { DurationListInput } from './inputs/DurationListInput'
import { KeyValueInput } from './inputs/KeyValueInput'
import { StringArrayInput } from './inputs/StringArrayInput'
import { TimeInput } from './inputs/TimeInput'

interface Props<T> {
  def: FieldDef<T>
  value: unknown
  onChange: (next: unknown) => void
  /** The value of the resource that is edited; undefined with `isNew`. */
  storedValue?: unknown
  isNew: boolean
  /** What is wrong with the value, in our words or in those of NATS. */
  error?: string
  /** Why the field cannot be changed. */
  lockedReason?: string
  /** The connected server is too old for the setting. */
  unsupportedReason?: string
  /** The section around the field already shows its name. */
  hideLabel?: boolean
}

/** One setting of a stream, consumer or bucket, drawn after its description. */
export function ConfigField<T>({ def, value, onChange, storedValue, isNew, error, lockedReason, unsupportedReason, hideLabel = false }: Props<T>) {
  const reason = unsupportedReason ?? lockedReason
  const isLocked = reason !== undefined
  const labelId = useId()
  const showsOwnError = ['text', 'number', 'bytes', 'duration'].includes(def.kind)

  return (
    <div data-testid={`field-${def.label}`}>
      {(!hideLabel || isLocked) && (
        <div className="flex items-center gap-2 mb-1">
          <span id={labelId} className={hideLabel ? 'sr-only' : 'block text-sm font-medium text-gray-700'}>
            {def.label}
          </span>
          {isLocked && (
            <Badge variant="warning" size="sm">
              {!unsupportedReason && <LockClosedIcon className="w-3 h-3 mr-1" />}
              {unsupportedReason ? 'Unsupported' : 'Read-only'}
            </Badge>
          )}
        </div>
      )}
      <fieldset disabled={isLocked && !showsOwnError && def.kind !== 'choice'} aria-label={hideLabel ? def.label : undefined} className="min-w-0">
        <FieldControl def={def} value={value} onChange={onChange} options={optionsFor(def, storedValue, isNew)} isLocked={isLocked} labelId={labelId} error={error} />
      </fieldset>
      {error && !showsOwnError && (
        <p role="alert" className="mt-1 text-xs text-status-error-text">
          {error}
        </p>
      )}
      {reason && <p className="text-xs text-status-warning-text mt-1">{reason}</p>}
      {!unsupportedReason && def.help && !hideLabel && <p className="text-xs text-content-tertiary mt-1">{def.help}</p>}
    </div>
  )
}

interface ControlProps<T> {
  def: FieldDef<T>
  value: unknown
  onChange: (next: unknown) => void
  options: ReturnType<typeof optionsFor>
  isLocked: boolean
  labelId: string
  error?: string
}

function FieldControl<T>({ def, value, onChange, options, isLocked, labelId, error }: ControlProps<T>) {
  const current = value ?? fallbackOf(def)
  const shared = { readOnly: isLocked, errorMessage: error, 'aria-labelledby': labelId }
  switch (def.kind) {
    case 'text':
      return <Input {...shared} value={String(current)} placeholder={def.placeholder} onChange={(e) => onChange(e.target.value)} />
    case 'duration':
      return <DurationField {...shared} value={Number(current)} fallback={Number(fallbackOf(def))} min={Number(def.min ?? 0)} onChange={onChange} />
    case 'durations':
      return <DurationListInput label={def.label} value={current as number[]} onChange={onChange} />
    case 'time':
      return <TimeInput value={value as string | undefined} onChange={onChange} readOnly={isLocked} aria-labelledby={labelId} />
    case 'number':
    case 'bytes':
      return (
        <Int64Field
          {...shared}
          value={current as Int}
          fallback={fallbackOf(def) as Int}
          min={def.min ?? 0}
          max={def.max ?? INT32_MAX}
          unlimited={def.unlimited}
          onChange={onChange}
        />
      )
    case 'flag':
      return (
        <label className="inline-flex items-center gap-2">
          <input
            type="checkbox"
            checked={current === true}
            onChange={(e) => onChange(e.target.checked)}
            className="rounded border-border-field disabled:cursor-not-allowed"
            aria-labelledby={labelId}
          />
          <span className="text-sm text-gray-700">{current ? 'Enabled' : 'Disabled'}</span>
        </label>
      )
    case 'choice':
      // A disabled <select> does not let its text be copied.
      return isLocked ? (
        <Input value={def.options?.find((option) => option.value === current)?.label ?? String(current)} readOnly aria-labelledby={labelId} />
      ) : (
        <Select
          value={String(current)}
          options={options.map(({ value, label }) => ({ value, label }))}
          onChange={(e) => onChange(e.target.value)}
          aria-labelledby={labelId}
        />
      )
    case 'subjects':
      return <SubjectsInput value={current as string[]} readOnly={isLocked} onChange={onChange} />
    case 'texts':
      return <StringArrayInput label={def.label} value={current as string[]} onChange={onChange} placeholder={def.placeholder} disabled={isLocked} />
    case 'labels':
      return <KeyValueInput value={current as Record<string, string>} onChange={onChange} disabled={isLocked} keyPlaceholder="team" valuePlaceholder="payments" />
    case 'placement':
      return <PlacementEditor value={value as StreamPlacement | undefined} onChange={onChange} />
    case 'source':
      return <StreamSourceEditor value={value as StreamSource | undefined} onChange={onChange} hideRemove />
    case 'sources':
      return <StreamSourcesArrayEditor value={value as StreamSource[] | undefined} onChange={onChange} />
    case 'republish':
      return <RePublishEditor value={value as StreamRePublish | undefined} onChange={onChange} />
    case 'transform':
      return <SubjectTransformEditor value={value as SubjectTransform | undefined} onChange={onChange} />
    case 'consumer_limits':
      return <ConsumerLimitsEditor value={value as StreamConsumerLimits | undefined} onChange={onChange} />
  }
}

interface SubjectsInputProps {
  value: string[]
  readOnly: boolean
  onChange: (next: string[]) => void
}

function SubjectsInput({ value, readOnly, onChange }: SubjectsInputProps) {
  const list = value.length > 0 ? value : ['']
  const rowKeys = useRowKeys(list.length)

  const replace = (index: number, ...items: string[]) => {
    for (let i = 1; i < items.length; i++) rowKeys.registerAdd()
    onChange(list.flatMap((item, i) => (i === index ? items : [item])))
  }
  const remove = (index: number) => {
    rowKeys.registerRemove(index)
    const next = list.filter((_, i) => i !== index)
    onChange(next.length > 0 ? next : [''])
  }
  /** A list from another place comes as one text; each of its subjects gets a field. */
  const paste = (index: number, event: ClipboardEvent<HTMLInputElement>) => {
    const items = event.clipboardData.getData('text').split(/[\s,;]+/).filter(Boolean)
    if (items.length < 2 || list[index].trim() !== '') return
    event.preventDefault()
    replace(index, ...items)
  }

  return (
    <div className="space-y-2">
      {list.map((subject, index) => (
        <div key={rowKeys.keys[index]} data-row className="flex gap-2 items-start">
          <div className="flex-1 min-w-0">
            <Input
              value={subject}
              readOnly={readOnly}
              errorMessage={readOnly ? undefined : subjectRowError(subject)}
              placeholder="orders.>"
              aria-label={`Subject ${index + 1}`}
              onChange={(e) => replace(index, e.target.value)}
              onPaste={(e) => paste(index, e)}
            />
          </div>
          {!readOnly && list.length > 1 && (
            <button
              type="button"
              onClick={() => remove(index)}
              className="p-1.5 text-red-500 hover:text-red-700 hover:bg-status-error-bg rounded shrink-0"
              aria-label={`Remove subject ${index + 1}`}
            >
              <CloseIcon className="w-5 h-5" />
            </button>
          )}
        </div>
      ))}
      {!readOnly && (
        <button type="button" data-repeatable onClick={() => { rowKeys.registerAdd(); onChange([...list, '']) }} className="text-sm text-accent hover:text-blue-800">
          + Add Subject
        </button>
      )}
    </div>
  )
}
