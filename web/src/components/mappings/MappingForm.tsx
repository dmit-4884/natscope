import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { MappingItem } from '@/api/mappings'
import { useUnsavedChanges, useLeave } from '@/components/common/unsavedChanges'
import { validateSubject } from '@/components/streams/config/streamConfigUtils'
import { Button, FieldErrors, Input, SubmitButton } from '@/components/ui'
import { useMessageTypes, useProtoSources } from '@/contexts/proto'
import { rivalsOf, shadowOf } from '@/shared/domain/resolveMapping'
import { stableJson } from '@/utils/stableJson'
import { ProtoTypePicker } from '../proto/ProtoTypePicker'
import { SchemaVersionPicker } from '../proto/SchemaVersionPicker'
import { SourcePicker } from '../proto/SourcePicker'
import { FramingFields } from './FramingFields'
import type { MappingValues } from './mappingValues'

interface Props {
  /** The mapping that is edited; null for a new one. */
  stored: MappingItem | null
  /** What the fields start with. */
  initial: MappingValues
  /** All mappings, to tell which of them would take the same subjects. */
  mappings: MappingItem[]
  suggestedPatterns: string[]
  /** Closes the form once it saved. */
  onSave: (values: MappingValues) => Promise<void>
  onClose: () => void
}

export function MappingForm({ stored, initial, mappings, suggestedPatterns, onSave, onClose }: Props) {
  const [start] = useState(initial)
  const [values, setValues] = useState(start)
  const [wrongFields, setWrongFields] = useState<string[]>([])
  const { messages } = useMessageTypes()
  const leave = useLeave()
  useUnsavedChanges(stableJson(values) !== stableJson(start))

  const form = useRef<HTMLDivElement>(null)
  useEffect(() => {
    // The row that opened the form may be far down the list.
    form.current?.scrollIntoView?.({ block: 'nearest' })
    form.current?.querySelector<HTMLElement>('button, input')?.focus({ preventScroll: true })
  }, [])

  const set = (patch: Partial<MappingValues>) => setValues((previous) => ({ ...previous, ...patch }))
  const hasType = (sourceId: string, messageType: string) =>
    messages.some((m) => m.sourceId === sourceId && m.fullName === messageType)
  const pickSource = (sourceId: string) =>
    set({ sourceId, pinnedFingerprint: '', messageType: hasType(sourceId, values.messageType) ? values.messageType : '' })

  const pattern = values.pattern.trim()
  const others = mappings.filter((m) => m.id !== stored?.id)
  const isTaken = others.some((m) => m.pattern === pattern && m.sourceId === values.sourceId)
  const patternError = validateSubject(pattern) ?? (isTaken ? 'This source maps the pattern already.' : undefined)
  // A type the source lost may stay while something else is corrected, but nobody picks one.
  const isKeptType = values.sourceId === stored?.sourceId && values.messageType === stored.messageType
  const isTypeFine = values.messageType !== '' && (isKeptType || hasType(values.sourceId, values.messageType))
  const canSave = pattern !== '' && !patternError && isTypeFine && wrongFields.length === 0

  return (
    <div ref={form} data-testid="mapping-form" className="mb-4 p-4 bg-surface-primary rounded-lg border border-border space-y-4">
      <h2 className="text-sm font-semibold text-gray-700">{stored ? 'Edit mapping' : 'New mapping'}</h2>
      <Field id="mapping-source" label="Source" required>
        <SourcePicker id="mapping-source" value={values.sourceId} onChange={pickSource} />
      </Field>
      <Field id="mapping-type" label="Message type" required>
        <ProtoTypePicker id="mapping-type" sourceId={values.sourceId} value={values.messageType} onChange={(messageType) => set({ messageType })} />
      </Field>
      <Field id="mapping-pattern" label="Subject pattern" required>
        <Input
          id="mapping-pattern"
          mono
          value={values.pattern}
          onChange={(e) => set({ pattern: e.target.value })}
          errorMessage={patternError}
          placeholder="orders.*"
          list="mapping-suggested-patterns"
        />
        <datalist id="mapping-suggested-patterns">
          {suggestedPatterns.map((suggested) => (
            <option key={suggested} value={suggested} />
          ))}
        </datalist>
        {pattern && !patternError && <Rivals mapping={{ id: stored?.id ?? '', pattern, createdAt: stored?.createdAt ?? Infinity }} others={others} />}
      </Field>
      <FieldErrors onChange={setWrongFields}>
        <FramingFields value={values.framing} onChange={(framing) => set({ framing })} />
      </FieldErrors>
      <Field id="mapping-schema-version" label="Schema version">
        <SchemaVersionPicker
          id="mapping-schema-version"
          sourceId={values.sourceId}
          value={values.pinnedFingerprint}
          onChange={(pinnedFingerprint) => set({ pinnedFingerprint })}
        />
        <p className="text-xs text-content-tertiary mt-1">Pin a revision to keep decoding with it after the source moves on.</p>
      </Field>
      <div className="flex justify-end gap-2 pt-2 border-t border-gray-100">
        <Button variant="secondary" onClick={() => leave(onClose)}>
          Cancel
        </Button>
        <SubmitButton onSubmit={() => onSave({ ...values, pattern })} disabled={!canSave}>
          {stored ? 'Save changes' : 'Add mapping'}
        </SubmitButton>
      </div>
    </div>
  )
}

function Field({ id, label, required, children }: { id: string; label: string; required?: boolean; children: ReactNode }) {
  return (
    <div>
      <label htmlFor={id} className="block text-xs font-medium text-gray-700 mb-1">
        {label} {required && <span aria-hidden="true" className="text-rose-500">*</span>}
      </label>
      {children}
    </div>
  )
}

const SHOWN_RIVALS = 3

/** Which mapping takes a subject that several of them match, told where the choice is not plain from the patterns. */
function Rivals({ mapping, others }: { mapping: { id: string; pattern: string; createdAt: number }; others: MappingItem[] }) {
  const { data: sources = [] } = useProtoSources()
  const sourceName = (id: string) => sources.find((s) => s.id === id)?.name ?? 'a deleted source'
  const shadow = shadowOf(mapping, others)
  const shadowed = shadow ? undefined : others.find((other) => other.pattern === mapping.pattern)
  const rivals = rivalsOf(mapping, others)
  if (!shadow && !shadowed && rivals.length === 0) return null

  return (
    <div className="mt-1 space-y-1 text-xs text-status-warning-text" data-testid="mapping-rivals">
      {shadow && (
        <p>
          {sourceName(shadow.sourceId)} maps this pattern already, to {shadow.messageType}. Of equal patterns the mapping
          created first decodes, so this one would never be used.
        </p>
      )}
      {shadowed && (
        <p>
          {sourceName(shadowed.sourceId)} maps this pattern too, to {shadowed.messageType}. This mapping was created first, so
          that one is not used.
        </p>
      )}
      {!shadow &&
        rivals.slice(0, SHOWN_RIVALS).map(({ mapping: rival, wins }) => (
          <p key={rival.id}>
            <code>{rival.pattern}</code> is as specific as this pattern. A subject both match decodes with{' '}
            {wins ? <code>{rival.pattern}</code> : 'this one'}, which sorts first.
          </p>
        ))}
    </div>
  )
}
