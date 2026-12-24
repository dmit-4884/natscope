import { useRef, useState } from 'react'
import { skipToken, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { datedFileName, downloadBlob } from '@/utils/download'
import { toast } from '@/utils/toast'
import { formatBytes } from '@/utils/formatters'
import { plural } from '@/utils/plural'
import { getErrorMessage, isOutcomeUnknown } from '@/api/errors'
import { Alert, Button, DownloadIcon, SubmitButton, UploadIcon } from '@/components/ui'
import ErrorAlert from '@/components/ui/ErrorAlert'
import { SettingsSection } from '@/components/settings/SettingsSection'
import { forgetMovedConnections, useConnections } from '@/contexts/connection'
import { sharedDataChanged } from '@/hooks/sharedData'
import {
  listSections,
  exportWorkspace,
  validateWorkspace,
  importWorkspace,
  type SectionReport,
  type WorkspaceStrategy,
} from '@/api/workspace'
import { SettingsPage } from './SettingsPage'
import { NameList, WorkspaceReport } from './WorkspaceReport'

const SECTIONS_QUERY_KEY = ['workspace', 'sections'] as const
const REPLACE_CONFIRM_WORD = 'REPLACE'

/** The largest file the server reads. */
const MAX_FILE_BYTES = 64 * 1024 * 1024

const STRATEGIES: { value: WorkspaceStrategy; label: string; effect: string }[] = [
  { value: 'merge', label: 'Merge', effect: 'adds and updates what the file has, keeps the rest' },
  { value: 'replace', label: 'Replace', effect: 'adds and updates what the file has, deletes the rest' },
]

interface WorkspaceFile {
  id: number
  name: string
  bytes: Uint8Array<ArrayBuffer>
}

/** What came of the last import, on the page until the next file. */
type Outcome =
  | { status: 'done'; file: string; reports: SectionReport[] }
  | { status: 'refused'; reason: string }
  | { status: 'unknown'; reason: string }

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
  const sections = sectionsQuery.data ?? []
  // Without what the title says of an export, such as "(no credentials)".
  const titleOf = (key: string) => (sections.find((s) => s.key === key)?.title ?? key).replace(/ \(.*\)$/, '')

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
  const [outcome, setOutcome] = useState<Outcome | null>(null)

  const closeConfirm = () => {
    setConfirmOpen(false)
    setConfirmText('')
  }

  // No keys stand for every section of the file. A key the file lacks does no harm. With no section picked the preview
  // is of all, to list what can be picked again.
  const keys = skipped.size === 0 ? [] : sections.map((s) => s.key).filter((key) => !skipped.has(key))
  const nothingPicked = skipped.size > 0 && keys.length === 0

  // A preview counts for this file, strategy and choice of sections alone. The hash leaves the bytes out.
  const validation = useQuery({
    queryKey: ['workspace', 'validation', file, strategy, keys],
    queryKeyHashFn: () => `workspace-validation-${file?.id}-${strategy}-${keys.join()}`,
    queryFn: file ? () => validateWorkspace(file.bytes, keys, strategy) : skipToken,
    // The rows stay in place while a choice of sections is checked; a new file or strategy starts over.
    placeholderData: (previous, query) =>
      query?.queryKey[2] === file && query.queryKey[3] === strategy ? previous : undefined,
    staleTime: 0,
    gcTime: 0,
  })
  const preview = validation.data
  const validating = validation.isFetching

  const exportMut = useMutation({
    mutationFn: (keys: string[]) => exportWorkspace(keys),
    onSuccess: (bytes) => {
      downloadBlob(new Blob([bytes], { type: 'application/json' }), datedFileName('natscope-workspace', 'json'))
      toast.success('Workspace exported — secrets (credentials, tokens, TLS keys) were not included')
    },
    onError: (e) => toast.error(`Export failed: ${getErrorMessage(e)}`),
  })

  const importMut = useMutation({
    mutationFn: (vars: { file: WorkspaceFile; keys: string[]; strat: WorkspaceStrategy; planId: string }) =>
      importWorkspace(vars.file.bytes, vars.keys, vars.strat, vars.planId),
    onSuccess: (reports, vars) => {
      setOutcome({ status: 'done', file: vars.file.name, reports })
      setFile(null)
    },
    onError: (e) => setOutcome({ status: isOutcomeUnknown(e) ? 'unknown' : 'refused', reason: getErrorMessage(e) }),
    // An import can touch connections, sources, mappings, templates and settings, and with them every decoded message.
    // The preview of the open file goes stale the same way.
    onSettled: () => {
      closeConfirm()
      sharedDataChanged(queryClient, 'everything')
      void forgetMovedConnections(queryClient, connections)
    },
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
    setOutcome(null)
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

  const selected = nothingPicked ? [] : (preview?.fileSections ?? []).flatMap((key) =>
    skipped.has(key) ? [] : (preview?.reports ?? []).filter((r) => r.key === key && !r.unknown))
  const problems = selected.reduce((total, r) => total + r.problems.length, 0)
  const deletions = selected.filter((r) => r.deleted.length > 0)
  const deleted = deletions.reduce((total, r) => total + r.deleted.length, 0)
  const changes = selected.reduce((total, r) => total + r.added.length + r.changed.length + r.deleted.length, 0)
  const left = selected.reduce((total, r) => total + r.skipped.length, 0)
  const canImport = validation.isSuccess && !validating && !importMut.isPending && changes > 0 && problems === 0

  const doImport = async () => {
    if (!file || !preview || !canImport) return
    setOutcome(null)
    try {
      await runImport({ file, keys, strat: strategy, planId: preview.planId })
    } catch {
      /* the page shows it */
    }
  }

  // A replacement deletes saved connections and proto sources with their credentials, so the user types a word first.
  const handleApply = () => {
    if (deleted === 0) return doImport()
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
              {STRATEGIES.map(({ value, label, effect }) => (
                <label key={value} className="flex items-center gap-1.5 text-sm text-gray-700">
                  <input
                    type="radio"
                    name="strategy"
                    checked={strategy === value}
                    onChange={() => handleStrategyChange(value)}
                    data-testid={`strategy-${value}`}
                  />
                  <span>
                    {label} <span className="text-content-muted">{effect}</span>
                  </span>
                </label>
              ))}
            </div>
          )}

          {outcome && <ImportOutcome outcome={outcome} titleOf={titleOf} onDismiss={() => setOutcome(null)} />}

          {validating && <p className="text-sm text-content-muted">Validating…</p>}
          {validation.isError && !validating && (
            <p role="alert" className="text-sm text-status-error-text" data-testid="workspace-file-error">
              {getErrorMessage(validation.error)}
            </p>
          )}

          {preview && (
            <div className="space-y-2" data-testid="import-reports">
              {preview.fileSections.length === 0 && <p className="text-sm text-content-muted">The file has no sections.</p>}
              {preview.fileSections.map((key) => {
                const report = preview.reports.find((r) => r.key === key)
                const picked = !skipped.has(key) && !report?.unknown
                return (
                  <div
                    key={key}
                    data-testid={`import-report-${key}`}
                    className={`flex items-start gap-2 p-2 rounded-md border ${report?.unknown ? 'border-amber-200 bg-status-warning-bg' : 'border-border'}`}
                  >
                    <input
                      type="checkbox"
                      className="mt-0.5 rounded text-accent focus:ring-border-focus"
                      aria-label={titleOf(key)}
                      disabled={report?.unknown}
                      checked={picked}
                      onChange={() => handleSectionToggle(key)}
                      data-testid={`import-section-${key}`}
                    />
                    <div className="min-w-0 text-sm">
                      <div className="font-medium text-gray-800">{titleOf(key)}</div>
                      {skipped.has(key) ? (
                        <p className="text-xs text-content-muted">Not imported.</p>
                      ) : (
                        report && <WorkspaceReport report={report} />
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          )}

          {!file || validation.isError ? null : confirmOpen ? (
            <div
              className="mt-2 p-3 rounded-md border border-red-300 bg-status-error-bg space-y-2"
              data-testid="replace-confirm"
            >
              <p className="text-sm text-red-800">
                This import deletes {plural(deleted, 'entry', 'entries')} for good, with the credentials, tokens and
                schemas they have:
              </p>
              <ul className="text-xs text-red-800" data-testid="replace-confirm-names">
                {deletions.map((r) => (
                  <li key={r.key}>
                    <span className="font-medium">{titleOf(r.key)}:</span> <NameList names={r.deleted} />
                  </li>
                ))}
              </ul>
              <label htmlFor="replace-confirm" className="block text-xs text-red-700">
                Type <code className="font-mono font-semibold">{REPLACE_CONFIRM_WORD}</code> to confirm.
              </label>
              <input
                id="replace-confirm"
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
                  {`Delete ${deleted} & apply`}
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
            <div className="mt-2 flex flex-wrap items-center gap-3">
              <SubmitButton
                variant={deleted > 0 ? 'danger' : 'primary'}
                onSubmit={handleApply}
                disabled={!canImport}
                data-testid="workspace-import-btn"
              >
                {`Apply ${strategy} import`}
              </SubmitButton>
              {problems > 0 && (
                <p className="text-sm text-status-error-text">
                  Correct the file, or clear the sections that cannot be imported.
                </p>
              )}
              {preview && !validating && selected.length > 0 && problems === 0 && changes === 0 && (
                <p className="text-sm text-content-muted">
                  {left > 0
                    ? 'There is nothing to import: the file holds only what is left out above or already in your workspace.'
                    : 'There is nothing to import: your workspace has all of it already.'}
                </p>
              )}
            </div>
          )}
        </SettingsSection>
      </div>
    </SettingsPage>
  )
}

function ImportOutcome({ outcome, titleOf, onDismiss }: { outcome: Outcome; titleOf: (key: string) => string; onDismiss: () => void }) {
  if (outcome.status === 'unknown') {
    return (
      <Alert variant="warning" title="The answer was lost, so the import may have gone through" data-testid="import-outcome">
        {outcome.reason}. The preview below compares the file with your workspace as it is now: what it still lists was
        not imported.
      </Alert>
    )
  }
  if (outcome.status === 'refused') {
    return (
      <Alert variant="error" title="Nothing was imported" data-testid="import-outcome">
        {outcome.reason}
      </Alert>
    )
  }
  const { reports, file } = outcome
  const unfinished = reports.some((r) => r.unfinished.length > 0)
  return (
    <Alert
      variant={unfinished ? 'warning' : 'success'}
      title={unfinished ? `${file} was imported, but some of it needs your attention` : `${file} was imported`}
      dismissible
      onDismiss={onDismiss}
      data-testid="import-outcome"
    >
      <div className="space-y-2">
        {unfinished && <p>Once the reason is gone, import the file again or refresh the source in Proto Files.</p>}
        {reports.map((report) => (
          <div key={report.key} data-testid={`import-result-${report.key}`}>
            <div className="font-medium">{titleOf(report.key)}</div>
            <WorkspaceReport report={report} done />
          </div>
        ))}
      </div>
    </Alert>
  )
}
