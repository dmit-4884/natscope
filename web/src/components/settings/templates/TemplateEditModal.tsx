import { useState, useEffect, useMemo } from 'react'
import { DestructiveConfirm, Modal, Button, SubmitButton } from '@/components/ui'
import { useUnsavedChanges } from '@/components/common/unsavedChanges'
import TemplateJsonEditor from '@/components/common/TemplateJsonEditor'
import { SubjectAutocomplete } from '@/components/common/SubjectAutocomplete'
import { HeadersEditor, type HeaderEntry } from '@/components/streams/publish/HeadersEditor'
import { EditableSubject } from '@/components/streams/publish/EditableSubject'
import { checkPayload } from '@/components/streams/publish/payloadCheck'
import { PayloadNote } from '@/components/streams/publish/PayloadNote'
import { validateSubject } from '@/components/streams/config/streamConfigUtils'
import { hasWildcards, parsePattern, countWildcards } from '@/components/streams/publish/subjectPatternUtils'
import { useActiveConnection } from '@/contexts/connection'
import { useAllStreamSubjects } from '@/contexts/streams/application/queries/useAllStreamSubjects'
import { useTemplates, type MessageTemplate } from '@/contexts/templates'
import { useSubmit } from '@/hooks/useSubmit'
import { jsonSyntaxError } from '@/utils/helpers'
import { onSubmitShortcut } from '@/hooks/submitShortcut'
import { stableJson } from '@/utils/stableJson'

type Mode = 'create' | 'edit' | 'duplicate'

export interface TemplateValues {
  name: string
  subject: string
  messageType: string
  data: string
  headers?: Record<string, string>
  wildcards?: string[]
}

interface Props {
  isOpen: boolean
  mode: Mode
  initial: Partial<Pick<MessageTemplate, 'name' | 'subject' | 'messageType' | 'data' | 'headers' | 'wildcards'>>
  onClose: () => void
  onSave: (values: TemplateValues) => Promise<void>
}

const titleByMode: Record<Mode, string> = {
  create: 'Save template',
  edit: 'Edit template',
  duplicate: 'Duplicate template',
}

const ctaByMode: Record<Mode, string> = {
  create: 'Save template',
  edit: 'Save changes',
  duplicate: 'Save copy',
}

function headersToEntries(headers?: Record<string, string>): HeaderEntry[] {
  return Object.entries(headers ?? {}).map(([key, value]) => ({ key, value }))
}

function entriesToHeaders(entries: HeaderEntry[]): Record<string, string> | undefined {
  const out: Record<string, string> = {}
  for (const e of entries) {
    const k = e.key.trim()
    if (!k) continue
    out[k] = e.value
  }
  return Object.keys(out).length > 0 ? out : undefined
}

export function TemplateEditModal({ isOpen, mode, initial, onClose, onSave }: Props) {
  const [name, setName] = useState(initial.name ?? '')
  const [subject, setSubject] = useState(initial.subject ?? '')
  const [messageType, setMessageType] = useState(initial.messageType ?? '')
  const [data, setData] = useState(initial.data ?? '')
  const [headerEntries, setHeaderEntries] = useState<HeaderEntry[]>(headersToEntries(initial.headers))
  const [wildcardValues, setWildcardValues] = useState<string[]>(initial.wildcards ?? [])

  // Pull every stream subject across the active connection for autocomplete.
  // The user can still type any pattern — these are suggestions only.
  const { connectionId } = useActiveConnection()
  const subjectOptions = useAllStreamSubjects(connectionId)

  useEffect(() => {
    if (!isOpen) return
    setName(initial.name ?? '')
    setSubject(initial.subject ?? '')
    setMessageType(initial.messageType ?? '')
    setData(initial.data ?? '')
    setHeaderEntries(headersToEntries(initial.headers))
    setWildcardValues(initial.wildcards ?? [])
  }, [isOpen, initial.name, initial.subject, initial.messageType, initial.data, initial.headers, initial.wildcards])

  // Wildcard array resizes to match the pattern; values are preserved
  // positionally so editing the pattern doesn't wipe filled-in values.
  const patternHasWildcards = useMemo(() => hasWildcards(subject), [subject])
  const patternSegments = useMemo(() => parsePattern(subject), [subject])
  const wildcardCount = useMemo(() => countWildcards(subject), [subject])
  useEffect(() => {
    setWildcardValues((prev) => {
      if (prev.length === wildcardCount) return prev
      const next = new Array(wildcardCount).fill('')
      for (let i = 0; i < Math.min(prev.length, wildcardCount); i++) next[i] = prev[i]
      return next
    })
  }, [wildcardCount])

  const payload = checkPayload(data, useMemo(() => jsonSyntaxError(data), [data]), messageType.trim() || undefined)
  const subjectError = validateSubject(subject)
  const { data: templates = [] } = useTemplates()
  const nameTaken = name.trim() !== initial.name && templates.some((t) => t.name === name.trim())
  // An empty template of a typed message is fine: the payload can be filled in when it is used.
  const canSave = name.trim().length > 0 && !subjectError && (data === '' || !payload.error)

  const handleSave = () => {
    if (!canSave) return
    // Strip trailing empties so unused wildcard slots aren't persisted as
    // `""`; leading/middle empties stay since they're positional markers.
    const trimmedWildcards = [...wildcardValues]
    while (trimmedWildcards.length > 0 && trimmedWildcards[trimmedWildcards.length - 1] === '') {
      trimmedWildcards.pop()
    }
    return onSave({
      name: name.trim(),
      subject: subject.trim(),
      messageType: messageType.trim(),
      data,
      headers: entriesToHeaders(headerEntries),
      wildcards: trimmedWildcards.length > 0 ? trimmedWildcards : undefined,
    })
  }
  const { submit: save, isSubmitting } = useSubmit(handleSave)

  const isEdited =
    stableJson([name, subject, messageType, data, entriesToHeaders(headerEntries) ?? {}, wildcardValues.filter(Boolean)]) !==
    stableJson([
      initial.name ?? '',
      initial.subject ?? '',
      initial.messageType ?? '',
      initial.data ?? '',
      initial.headers ?? {},
      (initial.wildcards ?? []).filter(Boolean),
    ])
  useUnsavedChanges(isOpen && isEdited)
  const [asksToDiscard, setAsksToDiscard] = useState(false)
  const close = () => {
    // Escape reaches this dialog as well as the question on top of it.
    if (asksToDiscard) return
    if (isEdited) setAsksToDiscard(true)
    else onClose()
  }

  return (
    <Modal
      isOpen={isOpen}
      onClose={close}
      title={titleByMode[mode]}
      size="xl"
      footer={
        <>
          <Button variant="secondary" onClick={close}>Cancel</Button>
          <SubmitButton disabled={!canSave} loading={isSubmitting} onSubmit={save}>{ctaByMode[mode]}</SubmitButton>
        </>
      }
    >
      <div className="px-6 py-4 space-y-4 overflow-y-auto" onKeyDown={onSubmitShortcut(save)}>
        <div>
          <label htmlFor="template-name" className="block text-sm font-medium text-gray-700 mb-1">
            Name <span className="text-rose-500">*</span>
          </label>
          <input
            id="template-name"
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. orders.create — happy path"
            className="w-full rounded-md border border-border-field px-3 py-2 text-sm focus:border-border-focus focus:ring-1 focus:ring-border-focus focus:outline-none"
          />
          {nameTaken && <p className="mt-1 text-xs text-status-warning-text">Another template has this name.</p>}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label htmlFor="template-subject" className="block text-sm font-medium text-gray-700 mb-1">Subject pattern</label>
            <SubjectAutocomplete
              inputId="template-subject"
              value={subject}
              onChange={setSubject}
              options={subjectOptions}
              placeholder="orders.*"
            />
            {subjectError && <p className="mt-1 text-xs text-status-error-text">{subjectError}</p>}
          </div>
          <div>
            <label htmlFor="template-message-type" className="block text-sm font-medium text-gray-700 mb-1">Message type</label>
            <input
              id="template-message-type"
              value={messageType}
              onChange={(e) => setMessageType(e.target.value)}
              placeholder="api.v1.OrderCreated"
              className="w-full rounded-md border border-border-field px-3 py-2 text-sm font-mono focus:border-border-focus focus:ring-1 focus:ring-border-focus focus:outline-none"
            />
          </div>
        </div>

        {patternHasWildcards && (
          <EditableSubject
            segments={patternSegments}
            pattern={subject}
            onValuesChange={setWildcardValues}
            wildcardValues={wildcardValues}
            onWildcardChange={(i, v) =>
              setWildcardValues((prev) => {
                const next = [...prev]
                next[i] = v
                return next
              })
            }
          />
        )}

        <div>
          <TemplateJsonEditor
            title="Payload"
            value={data}
            onChange={setData}
            error={data === '' ? null : payload.error}
            height="h-56"
            onSubmit={save}
          />
          <PayloadNote note={payload.note} />
        </div>

        <HeadersEditor
          headers={headerEntries}
          onAdd={() => setHeaderEntries([...headerEntries, { key: '', value: '' }])}
          onRemove={(i) => setHeaderEntries(headerEntries.filter((_, idx) => idx !== i))}
          onUpdate={(i, field, val) =>
            setHeaderEntries(headerEntries.map((h, idx) => (idx === i ? { ...h, [field]: val } : h)))
          }
        />
      </div>
      <DestructiveConfirm
        isOpen={asksToDiscard}
        title="Discard the changes?"
        description="What you entered for this template is not saved."
        confirmLabel="Discard"
        onCancel={() => setAsksToDiscard(false)}
        onConfirm={() => {
          setAsksToDiscard(false)
          onClose()
        }}
      />
    </Modal>
  )
}
