import { useCallback, useEffect, useMemo, useState } from 'react'
import { getErrorMessage } from '@/api/errors'
import type { MappingItem } from '@/api/mappings'
import { useLeave } from '@/components/common/unsavedChanges'
import { Alert, Button, DestructiveConfirm, Dropdown, PlusIcon, QueryErrorState, SearchInput, SkeletonRows } from '@/components/ui'
import { useCreateMapping, useDeleteMapping, useMappingHealthBatch, useMappingItems, useUpdateMapping } from '@/contexts/mappings'
import { useProtoSources } from '@/contexts/proto'
import { useStreamEntities } from '@/contexts/streams'
import { saveEdit } from '@/hooks/saveEdit'
import { useAddressState } from '@/hooks/useAddressState'
import { holdsText } from '@/utils/holdsText'
import { toast } from '@/utils/toast'
import { MappingForm } from './MappingForm'
import { MappingTable } from './MappingTable'
import { NEW_MAPPING, valuesOf, type MappingValues } from './mappingValues'

const FIELD_NAMES: Record<keyof MappingValues, string> = {
  sourceId: 'source',
  messageType: 'message type',
  pattern: 'subject pattern',
  framing: 'framing',
  pinnedFingerprint: 'schema version',
}

interface OpenForm {
  /** Null for a new mapping. */
  stored: MappingItem | null
  initial: MappingValues
}

/** The mappings with their health, and the form that adds or changes one. */
export function MappingsList({ connectionId }: { connectionId: string | null }) {
  const [{ q, source: sourceFilter, subject, type }, setAddress] = useAddressState('q', 'source', 'subject', 'type')
  const setSearch = useCallback((text: string) => setAddress({ q: text }), [setAddress])
  const [form, setForm] = useState<OpenForm | null>(null)
  const [pendingDelete, setPendingDelete] = useState<MappingItem | null>(null)
  const leave = useLeave()

  const createMutation = useCreateMapping()
  const updateMutation = useUpdateMapping()
  const deleteMutation = useDeleteMapping()
  const { data: items = [], isLoading, error, isLoadingError, refetch } = useMappingItems()
  const { data: sources = [] } = useProtoSources()
  const { streams } = useStreamEntities(connectionId)

  // A link to the form of a new mapping names what is known of it, see settingsPaths.mappings.
  useEffect(() => {
    if (!subject) return
    leave(() => setForm({ stored: null, initial: { ...NEW_MAPPING, pattern: subject, messageType: type, sourceId: sourceFilter } }))
    setAddress({ subject: '', type: '', source: '' })
  }, [subject, type, sourceFilter, setAddress, leave])

  const sourceNames = useMemo(() => new Map(sources.map((s) => [s.id, s.name])), [sources])
  const visible = useMemo(
    () =>
      items.filter(
        (m) => (!sourceFilter || m.sourceId === sourceFilter) && holdsText(q, m.pattern, m.messageType, sourceNames.get(m.sourceId)),
      ),
    [items, q, sourceFilter, sourceNames],
  )
  const suggestedPatterns = useMemo(() => {
    const mapped = new Set(items.map((m) => m.pattern))
    const subjects = new Set((streams ?? []).flatMap((stream) => [...stream.subjects]))
    return [...subjects].filter((subject) => !mapped.has(subject)).sort()
  }, [streams, items])

  const health = useMappingHealthBatch(useMemo(() => visible.map((m) => m.id), [visible]))
  const healthById = useMemo(() => new Map((health.data ?? []).map((h) => [h.id, h])), [health.data])

  /** Opening another form drops what the open one holds. */
  const open = (next: OpenForm | null) => leave(() => setForm(next))

  const save = async (values: MappingValues, overwrites = false) => {
    const stored = form?.stored
    try {
      if (stored) {
        const isSaved = await saveEdit({
          base: valuesOf(stored),
          next: values,
          read: async () => {
            const current = (await refetch()).data?.find((m) => m.id === stored.id)
            return current && valuesOf(current)
          },
          write: (patch) => updateMutation.mutateAsync({ id: stored.id, patch }),
          names: FIELD_NAMES,
          item: 'mapping',
          overwrites,
          onOverwrite: () => void save(values, true),
        })
        if (!isSaved) return
      } else {
        await createMutation.mutateAsync({ ...values, pinnedFingerprint: values.pinnedFingerprint || undefined })
      }
      toast.success(stored ? 'Mapping updated' : `Mapped ${values.pattern} to ${values.messageType}`)
      setForm(null)
    } catch {
      /* toasted by the global mutation handler */
    }
  }

  const performDelete = async () => {
    if (!pendingDelete) return
    try {
      await deleteMutation.mutateAsync(pendingDelete.id)
      if (pendingDelete.id === form?.stored?.id) setForm(null)
      toast.success('Mapping deleted')
    } catch {
      /* toasted by the global mutation handler */
    } finally {
      setPendingDelete(null)
    }
  }

  return (
    <div>
      <div className="flex flex-col sm:flex-row gap-3 mb-4">
        <SearchInput
          value={q}
          onChange={setSearch}
          placeholder="Search by pattern, type, or source…"
          debounce={200}
          resultsCount={visible.length}
          className="flex-1"
        />
        <div className="flex flex-wrap gap-3">
          <Dropdown
            label="Source"
            className="min-w-[180px] flex-1 sm:flex-none"
            value={sourceFilter}
            onChange={(source) => setAddress({ source })}
            options={[{ value: '', label: 'All sources' }, ...sources.map((s) => ({ value: s.id, label: s.name }))]}
          />
          <Button onClick={() => open({ stored: null, initial: NEW_MAPPING })} disabled={form?.stored === null} icon={<PlusIcon />}>
            Add mapping
          </Button>
        </div>
      </div>

      {form && (
        <MappingForm
          key={form.stored?.id ?? 'new'}
          stored={form.stored}
          initial={form.initial}
          mappings={items}
          suggestedPatterns={suggestedPatterns}
          onSave={save}
          onClose={() => setForm(null)}
        />
      )}

      {health.isError && (
        <Alert variant="warning" title="The health of the mappings could not be checked" className="mb-4">
          <p>{getErrorMessage(health.error)}</p>
          <Button size="sm" variant="secondary" className="mt-2" loading={health.isFetching} onClick={() => void health.refetch()}>
            Check again
          </Button>
        </Alert>
      )}

      <div className="overflow-hidden rounded-lg border border-border bg-surface-primary">
        {isLoading ? (
          <SkeletonRows className="p-4" />
        ) : isLoadingError ? (
          <QueryErrorState error={error} onRetry={() => void refetch()} />
        ) : (
          <MappingTable
            items={visible}
            all={items}
            healthById={healthById}
            isHealthUnknown={health.isError}
            sourceNamesById={sourceNames}
            onEdit={(item) => open({ stored: item, initial: valuesOf(item) })}
            onDelete={setPendingDelete}
            onAdd={form ? undefined : () => open({ stored: null, initial: NEW_MAPPING })}
          />
        )}
      </div>

      <DestructiveConfirm
        isOpen={pendingDelete !== null}
        title="Delete mapping"
        description={
          <span>
            Delete the mapping for <strong className="font-mono">{pendingDelete?.pattern}</strong>? Messages on this
            subject will no longer be decoded as <span className="font-mono">{pendingDelete?.messageType}</span>.
          </span>
        }
        onCancel={() => setPendingDelete(null)}
        onConfirm={performDelete}
      />
    </div>
  )
}
