import { useMemo, useRef, useState } from 'react'
import { describeFailure } from '@/api/errors'
import { Alert, Badge, Button, Modal, SubmitButton, TrashIcon, UploadIcon } from '@/components/ui'
import Tooltip from '@/components/common/Tooltip'
import { SourcePicker } from '@/components/proto/SourcePicker'
import { useImportMappings, useMappingItems } from '@/contexts/mappings'
import { useMessageTypes, useProtoSources, useStoredVersions } from '@/contexts/proto'
import { onSubmitShortcut } from '@/hooks/submitShortcut'
import { useFileDrop } from '@/hooks/useFileDrop'
import { cn } from '@/utils/cn'
import { plural } from '@/utils/plural'
import { toast } from '@/utils/toast'
import { FRAMING_LABELS } from './framingLabels'
import { reviewImport, type ReviewedMapping } from './importReview'
import { parseMappings, type ImportedMapping } from './mappingFile'

interface Row extends ImportedMapping {
  id: number
  sourceId: string
}

const PLACEHOLDER = `{
  "version": 3,
  "mappings": [
    { "pattern": "orders.>", "messageType": "shop.v1.Order" }
  ]
}`

export function ImportMappingsModal({ onClose }: { onClose: () => void }) {
  const [text, setText] = useState('')
  const [rows, setRows] = useState<Row[] | null>(null)
  const [error, setError] = useState('')
  const importMutation = useImportMappings()
  const { data: stored = [] } = useMappingItems()
  const { data: sources = [] } = useProtoSources()
  const { messages, isLoading: areTypesLoading, isLoadingError: areTypesUnknown } = useMessageTypes()

  const pinnedIn = [...new Set((rows ?? []).filter((r) => r.pinnedFingerprint && r.sourceId).map((r) => r.sourceId))].sort()
  const versions = useStoredVersions(pinnedIn)
  const types = useMemo(() => new Set(messages.map((m) => `${m.sourceId} ${m.fullName}`)), [messages])
  const reviewed = reviewImport(rows ?? [], {
    stored,
    sourceName: (id) => sources.find((s) => s.id === id)?.name ?? 'The source',
    hasType: (sourceId, messageType) => (areTypesLoading || areTypesUnknown ? undefined : types.has(`${sourceId} ${messageType}`)),
    hasVersion: (sourceId, fingerprint) => versions.get(sourceId)?.has(fingerprint),
  })
  const ready = reviewed.flatMap(({ row }) => (row ? [row] : []))
  const left = reviewed.length - ready.length

  const read = (json: string) => {
    const parsed = parseMappings(json)
    setError(parsed.ok ? '' : parsed.error)
    if (parsed.ok) setRows(parsed.mappings.map((mapping, id) => ({ ...mapping, id, sourceId: '' })))
  }

  const submit = async () => {
    setError('')
    try {
      const { created, updated } = await importMutation.mutateAsync(ready)
      const done = [created > 0 && `${plural(created, 'mapping')} added`, updated > 0 && `${updated} updated`].filter(Boolean)
      toast.success(`Import finished: ${done.join(', ')}`)
      onClose()
    } catch (err) {
      setError(describeFailure('import the mappings', err))
    }
  }

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={rows ? 'Import mappings: review' : 'Import mappings'}
      size={rows ? 'xl' : 'md'}
      footer={
        rows ? (
          <>
            <Button variant="secondary" onClick={() => setRows(null)}>
              Back
            </Button>
            <Button variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <SubmitButton onSubmit={submit} disabled={ready.length === 0} loading={importMutation.isPending}>
              {left > 0 && ready.length > 0 ? `Skip ${left} and import ${ready.length}` : `Import ${ready.length}`}
            </SubmitButton>
          </>
        ) : (
          <>
            <Button variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button onClick={() => read(text)} disabled={!text.trim()}>
              Continue
            </Button>
          </>
        )
      }
    >
      {rows ? <Review rows={rows} reviewed={reviewed} onChange={setRows} /> : <Pick text={text} onText={setText} onRead={read} />}
      {error && (
        <div className="px-6 pb-4">
          <Alert variant="error" role="alert" data-testid="import-error">
            {error}
          </Alert>
        </div>
      )}
    </Modal>
  )
}

function Pick({ text, onText, onRead }: { text: string; onText: (text: string) => void; onRead: (text: string) => void }) {
  const input = useRef<HTMLInputElement>(null)
  const readFile = (file: File | undefined) => void file?.text().then(onRead)
  const { isDragging, dropProps } = useFileDrop((files) => readFile(files.files[0]))

  return (
    <div className="p-6 space-y-5 overflow-y-auto" {...dropProps}>
      <button
        type="button"
        onClick={() => input.current?.click()}
        className={cn(
          'w-full px-6 py-8 border-2 border-dashed rounded-card hover:border-accent hover:bg-accent-light transition-colors flex flex-col items-center gap-3',
          isDragging ? 'border-accent bg-accent-light' : 'border-border-strong',
        )}
      >
        <UploadIcon className="w-6 h-6 text-content-tertiary" />
        <span className="text-sm font-medium text-content-primary">Drop a JSON file or click to browse</span>
      </button>
      <input
        ref={input}
        type="file"
        accept=".json"
        aria-label="File with mappings"
        className="hidden"
        onChange={(e) => {
          readFile(e.target.files?.[0])
          e.target.value = ''
        }}
      />
      <div>
        <label htmlFor="import-mappings-json" className="block text-sm font-medium text-gray-700 mb-1">
          Or paste JSON
        </label>
        <textarea
          id="import-mappings-json"
          value={text}
          onChange={(e) => onText(e.target.value)}
          onKeyDown={onSubmitShortcut(() => onRead(text))}
          spellCheck={false}
          placeholder={PLACEHOLDER}
          className="w-full h-44 px-3 py-2 text-xs font-mono leading-relaxed bg-surface-primary border border-border-field rounded-md focus:border-border-focus focus:ring-1 focus:ring-border-focus focus:outline-none resize-none"
        />
        <p className="mt-1 text-xs text-content-tertiary">The file does not name the sources of the mappings. You pick them in the next step.</p>
      </div>
    </div>
  )
}

function Review({ rows, reviewed, onChange }: { rows: Row[]; reviewed: ReviewedMapping[]; onChange: (rows: Row[]) => void }) {
  const [source, setSource] = useState('')
  const count = (effect: ReviewedMapping['effect']) => reviewed.filter((r) => !r.problem && r.effect === effect).length
  const wrong = reviewed.filter((r) => r.problem).length
  const parts = [
    `${count('add')} to add`,
    `${count('update')} to update`,
    count('same') > 0 && `${count('same')} unchanged`,
    wrong > 0 && `${wrong} not ready`,
  ].filter(Boolean)

  return (
    <div className="flex-1 flex flex-col overflow-hidden">
      <div className="px-6 pt-5 pb-4 border-b border-gray-100 bg-surface-secondary space-y-3">
        <p className="text-sm text-content-secondary" role="status" data-testid="import-summary">
          {parts.join(' · ')}
        </p>
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex-1 min-w-[12rem]">
            <label htmlFor="import-source-all" className="block text-xs font-medium text-gray-700 mb-1">
              Source for several mappings
            </label>
            <SourcePicker id="import-source-all" value={source} onChange={setSource} />
          </div>
          <Button onClick={() => onChange(rows.map((r) => ({ ...r, sourceId: source })))} disabled={!source || rows.length === 0}>
            Apply to all
          </Button>
          <Button
            variant="secondary"
            onClick={() => onChange(rows.map((r) => (r.sourceId ? r : { ...r, sourceId: source })))}
            disabled={!source || rows.every((r) => r.sourceId)}
          >
            Apply to the rest
          </Button>
        </div>
      </div>
      <ul className="flex-1 overflow-auto px-6 py-4 space-y-2" data-testid="review-table">
        {rows.length === 0 && <li className="py-6 text-center text-sm text-content-tertiary">Nothing left to import. Go back to pick another file.</li>}
        {rows.map((row, i) => (
          <ReviewRow
            key={row.id}
            row={row}
            review={reviewed[i]}
            onSource={(sourceId) => onChange(rows.map((r) => (r.id === row.id ? { ...r, sourceId } : r)))}
            onRemove={() => onChange(rows.filter((r) => r.id !== row.id))}
          />
        ))}
      </ul>
    </div>
  )
}

const EFFECT = {
  add: { label: 'Adds', variant: 'success' },
  update: { label: 'Updates', variant: 'warning' },
  same: { label: 'No change', variant: 'default' },
} as const

interface ReviewRowProps {
  row: Row
  review: ReviewedMapping
  onSource: (sourceId: string) => void
  onRemove: () => void
}

function ReviewRow({ row, review, onSource, onRemove }: ReviewRowProps) {
  const { problem, warnings, effect, before } = review
  const effectLook = EFFECT[effect]
  const isUnpicked = problem !== undefined && !row.sourceId
  return (
    <li
      data-testid={`review-row-${row.id}`}
      className={cn(
        'rounded-card border border-border border-l-4 bg-surface-primary p-3 flex flex-wrap items-start gap-3',
        problem ? (isUnpicked ? 'border-l-amber-400' : 'border-l-red-500') : warnings.length > 0 ? 'border-l-amber-400' : 'border-l-green-500',
      )}
    >
      <div className="flex-1 min-w-[14rem] space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <code className="px-2 py-0.5 rounded bg-surface-tertiary text-xs break-all">{row.pattern}</code>
          {!problem && (
            <Badge size="sm" variant={effectLook.variant}>
              {effectLook.label}
            </Badge>
          )}
          {row.framing && <Badge size="sm">{FRAMING_LABELS[row.framing.kind]}</Badge>}
          {row.pinnedFingerprint && <Badge size="sm">Pinned</Badge>}
        </div>
        <p className="text-xs text-content-tertiary font-mono break-all">
          {before && <span className="line-through">{before}</span>} → {row.messageType}
        </p>
        {problem && <p className={cn('text-xs', isUnpicked ? 'text-status-warning-text' : 'text-status-error-text')}>{problem}</p>}
        {warnings.map((warning) => (
          <p key={warning} className="text-xs text-status-warning-text">
            {warning}
          </p>
        ))}
      </div>
      <div className="w-56">
        <SourcePicker label={`Source of ${row.pattern}`} value={row.sourceId} onChange={onSource} />
      </div>
      <Tooltip content="Leave out of the import">
        <button
          type="button"
          onClick={onRemove}
          aria-label={`Leave out ${row.pattern}`}
          className="p-1.5 rounded-button text-content-muted hover:text-status-error-text hover:bg-status-error-bg transition-colors"
        >
          <TrashIcon className="w-4 h-4" />
        </button>
      </Tooltip>
    </li>
  )
}
