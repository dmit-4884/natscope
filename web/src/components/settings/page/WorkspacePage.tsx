import { useMemo, useRef, useState } from 'react'
import { skipToken, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { downloadBlob } from '@/utils/download'
import { toast } from '@/utils/toast'
import { formatBytes } from '@/utils/formatters'
import { plural } from '@/utils/plural'
import { describeFailure, getErrorMessage } from '@/api/errors'
import { Button, DownloadIcon, SubmitButton, UploadIcon } from '@/components/ui'
import ErrorAlert from '@/components/ui/ErrorAlert'
import { SettingsSection } from '@/components/settings/SettingsSection'
import { connectionMoved, useConnections } from '@/contexts/connection'
import { sharedDataChanged } from '@/hooks/sharedData'
import {
  listSections,
  exportWorkspace,
  validateWorkspace,
  importWorkspace,
  type WorkspaceStrategy,
} from '@/api/workspace'
import { SettingsPage } from './SettingsPage'

const SECTIONS_QUERY_KEY = ['workspace', 'sections'] as const
const REPLACE_CONFIRM_WORD = 'REPLACE'

/** The largest file the server reads. */
const MAX_FILE_BYTES = 64 * 1024 * 1024

function describeFileError(error: unknown): string {
  const reason = getErrorMessage(error)
  return /^invalid workspace file/i.test(reason) ? reason : `Invalid workspace file: ${reason}`
}

interface WorkspaceFile {
  id: number
  name: string
  bytes: Uint8Array<ArrayBuffer>
}

let filesOpened = 0

function toggle(set: Set<string>, key: string): Set<string> {
  const next = new Set(set)
  if (next.has(key)) next.delete(key)
  else next.add(key)
  return next
}

export default function WorkspacePage() {
  const queryClient = useQueryClient()
  const { data: connections = [] } = useConnections()

  // --- Sections (server state via React Query: handles StrictMode double-mount,
  // loading, and error without a hand-rolled useEffect) ---
  const sectionsQuery = useQuery({ queryKey: SECTIONS_QUERY_KEY, queryFn: listSections })
  const sections = useMemo(() => sectionsQuery.data ?? [], [sectionsQuery.data])

  // --- Export selection (defaults to all once sections load) ---
  const [exportSel, setExportSel] = useState<Set<string> | null>(null)
  const effectiveExportSel = exportSel ?? new Set(sections.map((s) => s.key))

  // --- Import state ---
  const fileRef = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<WorkspaceFile | null>(null)
  const [strategy, setStrategy] = useState<WorkspaceStrategy>('merge')
  const [skipped, setSkipped] = useState<Set<string>>(new Set())
  const [confirmText, setConfirmText] = useState('')
  const [confirmOpen, setConfirmOpen] = useState(false)

  const closeConfirm = () => {
    setConfirmOpen(false)
    setConfirmText('')
  }

  // The key holds the file and the strategy, so a report counts for that pair only. The hash leaves the bytes out.
  const validation = useQuery({
    queryKey: ['workspace', 'validation', file, strategy],
    queryKeyHashFn: () => `workspace-validation-${file?.id}-${strategy}`,
    queryFn: file ? () => validateWorkspace(file.bytes, [], strategy) : skipToken,
    staleTime: 0,
    gcTime: 0,
  })
  const reports = validation.data
  const validating = validation.isFetching

  const exportMut = useMutation({
    mutationFn: (keys: string[]) => exportWorkspace(keys),
    onSuccess: (bytes) => {
      downloadBlob(new Blob([bytes], { type: 'application/json' }), `natscope-workspace-${new Date().toISOString().split('T')[0]}.json`)
      toast.success('Workspace exported — secrets (credentials, tokens, TLS keys) were not included')
    },
    onError: (e) => toast.error(`Export failed: ${getErrorMessage(e)}`),
  })

  const importMut = useMutation({
    mutationFn: (vars: { bytes: Uint8Array<ArrayBuffer>; keys: string[]; strat: WorkspaceStrategy }) =>
      importWorkspace(vars.bytes, vars.keys, vars.strat),
    onSuccess: (results) => {
      const total = results.reduce((acc, r) => acc + r.created + r.updated + r.deleted, 0)
      toast.success(`Import applied: ${plural(total, 'change')}`)
      const warnings = results.flatMap((r) => r.warnings)
      warnings.forEach((w) => toast.warning(w))
      if (results.some((r) => r.key === 'connections' && r.updated + r.deleted > 0)) {
        for (const { id } of connections) connectionMoved(queryClient, id)
      }
      closeConfirm()
    },
    onError: (e) => toast.error(describeFailure('import the workspace', e)),
    // An import can touch connections, sources, mappings, templates and settings, and with them every decoded message.
    // The report of the open file goes stale the same way.
    onSettled: () => sharedDataChanged(queryClient, 'everything'),
  })
  const { mutateAsync: runImport } = importMut

  const handleFile = async (picked: File) => {
    if (picked.size > MAX_FILE_BYTES) {
      toast.error(`${picked.name} takes ${formatBytes(picked.size, 0)}, and an import reads ${formatBytes(MAX_FILE_BYTES, 0)} at most`)
      return
    }
    const bytes = new Uint8Array(await picked.arrayBuffer())
    if (bytes.length === 0) {
      toast.error(`${picked.name} is empty`)
      return
    }
    filesOpened += 1
    setFile({ id: filesOpened, name: picked.name, bytes })
    setSkipped(new Set())
    closeConfirm()
  }

  const handleStrategyChange = (next: WorkspaceStrategy) => {
    setStrategy(next)
    closeConfirm()
  }

  const handleSectionToggle = (key: string) => {
    setSkipped(toggle(skipped, key))
    closeConfirm()
  }

  const selected = (reports ?? []).filter((r) => !r.unknown && !skipped.has(r.key))
  const deletions = selected.reduce((total, r) => total + r.deleted, 0)
  const needsConfirm = strategy === 'replace' && deletions > 0
  const canImport = validation.isSuccess && !validating && !importMut.isPending && selected.length > 0

  // The API reads an empty list as every section of the file.
  const doImport = async () => {
    if (!file || !canImport) return
    try {
      await runImport({ bytes: file.bytes, keys: selected.map((r) => r.key), strat: strategy })
    } catch {
      /* toasted by the mutation */
    }
  }

  // A replacement deletes saved connections and proto sources with their credentials, so the user types a word first.
  const handleApply = () => {
    if (!needsConfirm) return doImport()
    setConfirmOpen(true)
  }

  return (
    <SettingsPage
      title="Workspace"
      description="Export and import connections, proto sources, mappings, templates, and settings."
      meta="Secrets (credentials, tokens, TLS keys) are never exported"
    >
      <div data-testid="workspace-page" className="space-y-6">
        <SettingsSection
          title="Export workspace"
          description="Select what to include. Secrets (credentials, tokens, TLS keys) are never exported."
          icon={<DownloadIcon />}
        >
          {sectionsQuery.isLoading ? (
            <p className="text-sm text-content-muted">Loading sections…</p>
          ) : sectionsQuery.isLoadingError ? (
            <ErrorAlert message={`Failed to load sections: ${getErrorMessage(sectionsQuery.error)}`} onRetry={sectionsQuery.refetch} />
          ) : sections.length === 0 ? (
            <p className="text-sm text-content-muted">No sections available.</p>
          ) : (
            <div className="space-y-2" data-testid="export-sections">
              {sections.map((s) => (
                <label key={s.key} className="flex items-center gap-2 text-sm text-gray-700">
                  <input
                    type="checkbox"
                    className="rounded text-accent focus:ring-border-focus"
                    checked={effectiveExportSel.has(s.key)}
                    onChange={() => setExportSel(toggle(effectiveExportSel, s.key))}
                    data-testid={`export-section-${s.key}`}
                  />
                  <span>
                    {s.title} <span className="text-content-muted">({s.count})</span>
                  </span>
                </label>
              ))}
            </div>
          )}
          <div>
            <Button
              onClick={() => exportMut.mutate([...effectiveExportSel])}
              disabled={effectiveExportSel.size === 0}
              loading={exportMut.isPending}
              data-testid="workspace-export-btn"
            >
              Download workspace
            </Button>
          </div>
        </SettingsSection>

        <SettingsSection
          title="Import workspace"
          description="Upload a workspace file to preview changes before applying."
          icon={<UploadIcon />}
        >
          <div className="flex flex-wrap items-center gap-3">
            <input
              ref={fileRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              data-testid="workspace-file-input"
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) void handleFile(f)
                e.target.value = ''
              }}
            />
            <Button variant="secondary" onClick={() => fileRef.current?.click()}>
              Choose file…
            </Button>
            {file && <span className="text-xs text-content-tertiary">{file.name}</span>}
          </div>

          {file && (
            <div className="flex flex-wrap items-center gap-4">
              <span className="text-sm font-medium text-gray-700">Strategy</span>
              {(['merge', 'replace'] as WorkspaceStrategy[]).map((s) => (
                <label key={s} className="flex items-center gap-1.5 text-sm text-gray-700">
                  <input
                    type="radio"
                    name="strategy"
                    checked={strategy === s}
                    onChange={() => handleStrategyChange(s)}
                    data-testid={`strategy-${s}`}
                  />
                  <span className="capitalize">{s}</span>
                </label>
              ))}
            </div>
          )}

          {validating && <p className="text-sm text-content-muted">Validating…</p>}
          {validation.isError && !validating && (
            <p role="alert" className="text-sm text-status-error-text" data-testid="workspace-file-error">
              {describeFileError(validation.error)}
            </p>
          )}

          {reports && (
            <div className="space-y-2" data-testid="import-reports">
              {reports.length === 0 && <p className="text-sm text-content-muted">File has no sections.</p>}
              {reports.map((r) => (
                <div
                  key={r.key}
                  data-testid={`import-report-${r.key}`}
                  className={`flex items-start gap-2 p-2 rounded-md border ${r.unknown ? 'border-amber-200 bg-status-warning-bg' : 'border-border'}`}
                >
                  <input
                    type="checkbox"
                    className="mt-0.5 rounded text-accent focus:ring-border-focus"
                    disabled={r.unknown}
                    checked={!r.unknown && !skipped.has(r.key)}
                    onChange={() => handleSectionToggle(r.key)}
                    data-testid={`import-section-${r.key}`}
                  />
                  <div className="text-sm">
                    <div className="font-medium text-gray-800">{r.key}</div>
                    {r.unknown ? (
                      <div className="text-xs text-amber-700">Unknown section — not supported, will be skipped.</div>
                    ) : (
                      <div className="text-xs text-content-tertiary">
                        <span className="text-green-700">{r.created} new</span>
                        {' · '}
                        <span className="text-accent-text">{r.updated} updated</span>
                        {r.deleted > 0 && (
                          <>
                            {' · '}
                            <span className="text-red-700" data-testid={`import-report-${r.key}-deleted`}>
                              {r.deleted} deleted
                            </span>
                          </>
                        )}
                        {r.conflicts.length > 0 && (
                          <>
                            {' · '}
                            <span className="text-amber-700">{plural(r.conflicts.length, 'conflict')}</span>
                          </>
                        )}
                      </div>
                    )}
                    {r.warnings.map((w, i) => (
                      <div key={i} className="text-xs text-status-warning-text mt-0.5">
                        ⚠ {w}
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}

          {!file || validation.isError ? null : confirmOpen ? (
            <div
              className="mt-2 p-3 rounded-md border border-red-300 bg-status-error-bg space-y-2"
              data-testid="replace-confirm"
            >
              <p className="text-sm text-red-800">
                This <strong>replace</strong> import will permanently delete{' '}
                <strong>{deletions}</strong> existing item{deletions === 1 ? '' : 's'} (including
                saved connections and their credentials, and proto sources and their git tokens). This cannot be
                undone.
              </p>
              <p className="text-xs text-red-700">
                Type <code className="font-mono font-semibold">{REPLACE_CONFIRM_WORD}</code> to confirm.
              </p>
              <input
                type="text"
                autoFocus
                value={confirmText}
                onChange={(e) => setConfirmText(e.target.value)}
                placeholder={REPLACE_CONFIRM_WORD}
                data-testid="replace-confirm-input"
                className="w-40 px-3 py-1.5 text-sm border border-red-300 rounded-md focus:ring-status-error-border focus:border-status-error-border"
              />
              <div className="flex items-center gap-2">
                <SubmitButton
                  variant="danger"
                  onSubmit={doImport}
                  disabled={confirmText !== REPLACE_CONFIRM_WORD || !canImport}
                  data-testid="replace-confirm-btn"
                >
                  {`Delete ${deletions} & apply`}
                </SubmitButton>
                <Button
                  variant="secondary"
                  onClick={closeConfirm}
                >
                  Cancel
                </Button>
              </div>
            </div>
          ) : (
            <div className="mt-2">
              <SubmitButton
                variant={needsConfirm ? 'danger' : 'primary'}
                onSubmit={handleApply}
                disabled={!canImport}
                data-testid="workspace-import-btn"
              >
                {`Apply ${strategy} import`}
              </SubmitButton>
            </div>
          )}
        </SettingsSection>
      </div>
    </SettingsPage>
  )
}
