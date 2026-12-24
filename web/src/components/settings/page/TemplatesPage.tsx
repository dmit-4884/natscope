import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { describeFailure, getErrorMessage } from '@/api/errors'
import { toast } from '@/utils/toast'
import { formatDate, formatDateTime } from '@/utils/formatters'
import { changedFields } from '@/utils/changedFields'
import { plural } from '@/utils/plural'
import { stableJson } from '@/utils/stableJson'
import {
  Button,
  DataTable,
  DestructiveConfirm,
  EmptyState,
  QueryErrorState,
  RowActionButton,
  SearchInput,
  SkeletonRows,
  DocumentIcon,
  type DataTableColumn,
} from '@/components/ui'
import {
  useTemplates,
  useCreateTemplate,
  useUpdateTemplate,
  useDeleteTemplate,
  useBulkCreateTemplates,
  useDeleteAllTemplates,
  type MessageTemplate,
} from '@/contexts/templates'
import { TemplateEditModal, type TemplateValues } from '../templates/TemplateEditModal'
import { ImportTemplatesModal } from '../templates/ImportTemplatesModal'
import { exportToFile, exportToClipboard } from '../templates/templateImportExport'
import { SettingsPage } from './SettingsPage'

type ModalState =
  | { kind: 'closed' }
  | { kind: 'create'; initial: Partial<TemplateValues> }
  | { kind: 'edit'; id: string; initial: TemplateValues }
  | { kind: 'duplicate'; initial: TemplateValues }

const sortByUpdatedDesc = (a: MessageTemplate, b: MessageTemplate) => b.updatedAt - a.updatedAt

function formatRelative(ts: number): string {
  const diff = Date.now() - ts
  if (diff < 60_000) return 'just now'
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`
  if (diff < 7 * 86_400_000) return `${Math.floor(diff / 86_400_000)}d ago`
  return formatDate(ts)
}

function headerCount(h?: Record<string, string>): number {
  return h ? Object.keys(h).length : 0
}

const FIELD_NAMES: Record<keyof TemplateValues, string> = {
  name: 'name',
  subject: 'subject',
  messageType: 'message type',
  data: 'payload',
  headers: 'headers',
  wildcards: 'wildcard values',
}

/** Without headers and wildcards left out, so that a removed one counts as a change. */
const allFields = ({ name, subject, messageType, data, headers = {}, wildcards = [] }: TemplateValues) => ({
  name, subject, messageType, data, headers, wildcards,
})

export default function TemplatesPage() {
  const { data: templates = [], isFetched: templatesLoaded, isLoading, error, isLoadingError, refetch } = useTemplates()
  const createMutation = useCreateTemplate()
  const updateMutation = useUpdateTemplate()
  const deleteMutation = useDeleteTemplate()
  const bulkCreateMutation = useBulkCreateTemplates()
  const deleteAllMutation = useDeleteAllTemplates()

  const [searchParams, setSearchParams] = useSearchParams()

  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [modal, setModal] = useState<ModalState>({ kind: 'closed' })
  const [showImport, setShowImport] = useState(false)
  const [pendingDelete, setPendingDelete] = useState<
    | { kind: 'one'; id: string; name: string }
    | { kind: 'bulk'; ids: string[] }
    | { kind: 'all' }
    | null
  >(null)

  // Deep-link handling: ?edit=<id> opens edit, ?create=1 opens create.
  useEffect(() => {
    const editId = searchParams.get('edit')
    const create = searchParams.get('create')
    if (editId) {
      if (!templatesLoaded) return // wait for load, don't strip the param yet
      const t = templates.find((x) => x.id === editId)
      if (t) {
        setModal({
          kind: 'edit',
          id: t.id,
          initial: { name: t.name, subject: t.subject, messageType: t.messageType, data: t.data, headers: t.headers, wildcards: t.wildcards },
        })
      } else {
        toast.error('Template not found')
      }
      const next = new URLSearchParams(searchParams)
      next.delete('edit')
      setSearchParams(next, { replace: true })
    } else if (create) {
      setModal({ kind: 'create', initial: {} })
      const next = new URLSearchParams(searchParams)
      next.delete('create')
      setSearchParams(next, { replace: true })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, templates, templatesLoaded])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = q
      ? templates.filter(
          (t) =>
            t.name.toLowerCase().includes(q) ||
            t.subject.toLowerCase().includes(q) ||
            t.messageType.toLowerCase().includes(q),
        )
      : [...templates]
    return list.sort(sortByUpdatedDesc)
  }, [templates, query])

  /** The marked templates on screen: a search leaves the others alone. */
  const chosen = filtered.filter((t) => selected.has(t.id))
  const allFilteredSelected = filtered.length > 0 && filtered.every((t) => selected.has(t.id))

  const toggleAll = () => {
    if (allFilteredSelected) setSelected(new Set())
    else setSelected(new Set(filtered.map((t) => t.id)))
  }

  const toggleOne = (id: string) => {
    const next = new Set(selected)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    setSelected(next)
  }

  const closeModal = () => setModal({ kind: 'closed' })

  const handleSave = async (values: TemplateValues, overwrites = false) => {
    const editing = modal.kind === 'edit'
    try {
      if (editing) {
        const { id, initial } = modal
        // Only what changed here goes out, so a change of another field somebody else made meanwhile stays.
        const patch = changedFields(allFields(initial), allFields(values))
        const fields = Object.keys(patch) as (keyof TemplateValues)[]
        const current = (await refetch()).data?.find((t) => t.id === id)
        const theirs = current ? fields.filter((field) => stableJson(allFields(current)[field]) !== stableJson(allFields(initial)[field])) : []
        if (theirs.length > 0 && !overwrites) {
          toast.warning(`Somebody changed the ${theirs.map((field) => FIELD_NAMES[field]).join(' and the ')} of this template since you opened it.`, {
            action: { label: 'Save mine', onClick: () => void handleSave(values, true) },
          })
          return
        }
        if (fields.length > 0) await updateMutation.mutateAsync({ id, patch })
      } else {
        await createMutation.mutateAsync(values)
      }
      toast.success(`${editing ? 'Updated' : 'Saved'} "${values.name}"`)
      closeModal()
    } catch (e) {
      toast.error(describeFailure(editing ? 'update the template' : 'save the template', e))
    }
  }

  const handleDelete = (id: string, name: string) => {
    setPendingDelete({ kind: 'one', id, name })
  }

  const handleBulkDelete = () => {
    const ids = chosen.map((t) => t.id)
    if (ids.length === 0) return
    setPendingDelete({ kind: 'bulk', ids })
  }

  const handleClearAll = () => {
    if (templates.length === 0) return
    setPendingDelete({ kind: 'all' })
  }

  const performPendingDelete = async () => {
    if (!pendingDelete) return
    if (pendingDelete.kind === 'one') {
      const { id, name } = pendingDelete
      try {
        await deleteMutation.mutateAsync(id)
        setSelected((s) => {
          const next = new Set(s)
          next.delete(id)
          return next
        })
        toast.success(`Deleted "${name}"`)
      } catch (e) {
        toast.error(describeFailure('delete the template', e))
      }
      setPendingDelete(null)
    } else if (pendingDelete.kind === 'bulk') {
      const { ids } = pendingDelete
      // No backend bulk-delete RPC exists yet — issue concurrent deletes.
      // Tolerable for the cap of ~100 templates we expect users to have.
      const results = await Promise.allSettled(ids.map((id) => deleteMutation.mutateAsync(id)))
      const failedIds = ids.filter((_, i) => results[i].status === 'rejected')
      setSelected(new Set(failedIds))
      if (failedIds.length === 0) {
        toast.success(`Deleted ${plural(ids.length, 'template')}`)
      } else {
        const firstError = results.find((r): r is PromiseRejectedResult => r.status === 'rejected')?.reason
        toast.error(
          `Deleted ${ids.length - failedIds.length} of ${ids.length}, ${failedIds.length} failed: ` +
            getErrorMessage(firstError),
        )
      }
      setPendingDelete(null)
    } else {
      try {
        const n = await deleteAllMutation.mutateAsync()
        setSelected(new Set())
        toast.success(`Cleared ${n} templates`)
      } catch (e) {
        toast.error(describeFailure('delete the templates', e))
      }
      setPendingDelete(null)
    }
  }

  const pendingDeleteDescription = (() => {
    if (!pendingDelete) return null
    if (pendingDelete.kind === 'one') return <span>Delete template <strong>{pendingDelete.name}</strong>?</span>
    if (pendingDelete.kind === 'bulk') {
      const names = templates.filter((t) => pendingDelete.ids.includes(t.id)).map((t) => t.name)
      return (
        <>
          <p>Delete {names.length === 1 ? 'this template' : `these ${names.length} templates`}?</p>
          <ul className="mt-2 max-h-48 list-disc overflow-auto pl-5">
            {names.map((name, i) => (
              <li key={i} className="break-all">
                {name}
              </li>
            ))}
          </ul>
        </>
      )
    }
    return (
      <span>
        Delete <strong>ALL {templates.length}</strong> templates? This cannot be undone.
      </span>
    )
  })()

  const handleImport = async (incoming: TemplateValues[]) => {
    const n = await bulkCreateMutation.mutateAsync(incoming)
    toast.success(`Imported ${plural(n, 'template')}`)
  }

  const exported = chosen.length > 0 ? chosen : templates
  const exportCount = chosen.length > 0 ? ` (${chosen.length})` : ''

  const handleExportFile = () => {
    if (templates.length === 0) {
      toast.info('No templates to export')
      return
    }
    exportToFile(exported)
  }

  const handleExportClipboard = async () => {
    if (templates.length === 0) {
      toast.info('No templates to export')
      return
    }
    try {
      await exportToClipboard(exported)
      toast.success(`${plural(exported.length, 'template')} copied to clipboard`)
    } catch (error) {
      toast.error(getErrorMessage(error))
    }
  }

  const total = templates.length
  const visible = filtered.length

  const columns: DataTableColumn<MessageTemplate>[] = [
    {
      key: 'select',
      width: 'w-10',
      header: (
        <input
          type="checkbox"
          checked={allFilteredSelected}
          onChange={toggleAll}
          aria-label="Select all"
        />
      ),
      render: (t) => (
        <input
          type="checkbox"
          checked={selected.has(t.id)}
          onChange={() => toggleOne(t.id)}
          aria-label={`Select ${t.name}`}
        />
      ),
    },
    {
      key: 'name',
      header: 'Name',
      render: (t) => (
        <span className="block font-medium text-gray-800 truncate" title={t.name}>
          {t.name}
        </span>
      ),
    },
    {
      key: 'subject',
      header: 'Subject',
      from: 480,
      render: (t) => (
        <span className="block font-mono text-xs text-content-secondary truncate" title={t.subject}>
          {t.subject || '—'}
        </span>
      ),
    },
    {
      key: 'messageType',
      header: 'Message type',
      from: 600,
      render: (t) => (
        <span className="block font-mono text-xs text-accent-text truncate" title={t.messageType}>
          {t.messageType || '—'}
        </span>
      ),
    },
    {
      key: 'headers',
      header: 'Headers',
      from: 720,
      width: 'w-24',
      render: (t) => <span className="text-xs text-content-tertiary">{headerCount(t.headers) || '—'}</span>,
    },
    {
      key: 'updated',
      header: 'Updated',
      from: 720,
      width: 'w-32',
      render: (t) => (
        <span className="text-xs text-content-tertiary" title={formatDateTime(t.updatedAt)}>
          {formatRelative(t.updatedAt)}
        </span>
      ),
    },
  ]

  return (
    <SettingsPage
      title="Templates"
      description="Reusable publish payloads — saved subject, message type, JSON body, and headers"
      meta={templatesLoaded ? `${plural(total, 'template')}${query ? ` · ${visible} matching` : ''}` : null}
      scroll="fill"
      actions={
        <>
          <Button variant="secondary" onClick={() => setShowImport(true)}>
            Import
          </Button>
          <Button variant="secondary" onClick={handleExportFile}>
            Export{exportCount}
          </Button>
          <Button variant="secondary" onClick={handleExportClipboard}>
            Copy{exportCount}
          </Button>
          <Button onClick={() => setModal({ kind: 'create', initial: {} })}>
            New template
          </Button>
        </>
      }
    >
      <div className="flex flex-col sm:flex-row sm:items-center gap-3 mb-4">
        <SearchInput
          value={query}
          onChange={setQuery}
          placeholder="Search by name, subject, or message type…"
          debounce={200}
          resultsCount={filtered.length}
          className="flex-1"
        />
        {chosen.length > 0 && (
          <Button variant="danger" size="sm" onClick={handleBulkDelete} loading={deleteMutation.isPending}>
            Delete selected ({chosen.length})
          </Button>
        )}
        {total > 0 && chosen.length === 0 && (
          <Button variant="ghost" size="sm" onClick={handleClearAll} loading={deleteAllMutation.isPending}>
            Clear all
          </Button>
        )}
      </div>

      <div className="flex-1 overflow-auto rounded-lg border border-border bg-surface-primary">
        {isLoading ? (
          <SkeletonRows className="p-4" />
        ) : isLoadingError ? (
          <QueryErrorState error={error} onRetry={() => void refetch()} />
        ) : total === 0 ? (
          <TemplatesEmptyState onCreate={() => setModal({ kind: 'create', initial: {} })} />
        ) : visible === 0 ? (
          <EmptyState
            title="No matching templates"
            description={`No templates match “${query}”. Try a different search.`}
          />
        ) : (
          <DataTable
            className="table-fixed"
            columns={columns}
            items={filtered}
            rowKey={(t) => t.id}
            rowActions={(t) => (
              <>
                <RowActionButton
                  kind="edit"
                  onClick={() =>
                    setModal({
                      kind: 'edit',
                      id: t.id,
                      initial: { name: t.name, subject: t.subject, messageType: t.messageType, data: t.data, headers: t.headers, wildcards: t.wildcards },
                    })
                  }
                  label={`Edit template ${t.name}`}
                />
                <RowActionButton
                  kind="duplicate"
                  onClick={() =>
                    setModal({
                      kind: 'duplicate',
                      initial: {
                        name: `${t.name} (copy)`,
                        subject: t.subject,
                        messageType: t.messageType,
                        data: t.data,
                        headers: t.headers,
                        wildcards: t.wildcards,
                      },
                    })
                  }
                  label={`Duplicate template ${t.name}`}
                />
                <RowActionButton
                  kind="delete"
                  onClick={() => handleDelete(t.id, t.name)}
                  label={`Delete template ${t.name}`}
                />
              </>
            )}
          />
        )}
      </div>

      <TemplateEditModal
        isOpen={modal.kind !== 'closed'}
        mode={modal.kind === 'closed' ? 'create' : modal.kind}
        initial={modal.kind === 'closed' ? {} : modal.initial}
        onClose={closeModal}
        onSave={(values) => handleSave(values)}
      />

      <ImportTemplatesModal
        isOpen={showImport}
        onClose={() => setShowImport(false)}
        onImport={handleImport}
      />

      <DestructiveConfirm
        isOpen={pendingDelete !== null}
        title={pendingDelete?.kind === 'all' ? 'Delete all templates' : 'Delete template'}
        description={pendingDeleteDescription}
        confirmLabel={pendingDelete?.kind === 'all' ? 'Delete all' : 'Delete'}
        onCancel={() => setPendingDelete(null)}
        onConfirm={performPendingDelete}
      />
    </SettingsPage>
  )
}

function TemplatesEmptyState({ onCreate }: { onCreate: () => void }) {
  return (
    <EmptyState
      icon={<DocumentIcon className="w-full h-full" />}
      title="No templates yet"
      description="Save reusable payloads while publishing, or create one here."
      action={<Button onClick={onCreate}>New template</Button>}
    />
  )
}
