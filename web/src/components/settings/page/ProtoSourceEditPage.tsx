import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Alert, Badge, Button, Input, SubmitButton, Toggle } from '@/components/ui'
import { PageFrame } from '@/components/common/PageFrame'
import { useUnsavedChanges } from '@/components/common/unsavedChanges'
import { describeFailure, getErrorMessage, isOutcomeUnknown } from '@/api/errors'
import { plural } from '@/utils/plural'
import {
  useCreateProtoSource,
  useUpdateProtoSource,
  useValidateLocalPath,
  useValidateRepository,
  useProtoSource,
  useRefreshSource,
} from '@/contexts/proto'
import type {
  CompileOutcome,
  CreateProtoSourceRequest,
  ProtoSource,
  ProtoSourceType,
  UpdateProtoSourceRequest,
} from '@/api/protoSources'
import { CompileDiagnosticsList } from '@/components/proto/CompileDiagnosticsList'
import { SourceTokenField } from '@/components/proto/SourceTokenField'
import { SchemaUploadPicker } from '@/components/proto/SchemaUploadPicker'
import type { PreparedUpload } from '@/components/proto/schemaUpload'
import { useSettingsPaths } from '@/contexts/connection'

// Splits a textarea value into a clean list of paths. Accepts both newlines
// and commas as separators (often pasted from CLI args, JSON arrays, etc.).
function parsePathList(text: string): string[] {
  return text
    .split(/[\n,]/)
    .map((s) => s.trim())
    .filter(Boolean)
}

interface Props {
  mode: 'create' | 'edit'
}

const TYPE_OPTIONS: { value: ProtoSourceType; label: string; hint: string }[] = [
  { value: 'git', label: 'Git Repository', hint: 'Auto-walk · from tag' },
  { value: 'local', label: 'Local Directory', hint: 'Auto-walk · watched folder' },
  { value: 'upload', label: 'Upload', hint: 'Files, folder or descriptor set' },
  { value: 'bsr', label: 'Buf Schema Registry', hint: 'Module · by label or commit' },
]

const TYPE_BADGE: Record<ProtoSourceType, 'primary' | 'warning' | 'success'> = {
  git: 'primary',
  local: 'warning',
  upload: 'success',
  bsr: 'primary',
}

const EMPTY_DRAFT = JSON.stringify({
  sourceType: 'git',
  name: '',
  repository: '',
  token: '',
  localPath: '',
  watcherEnabled: true,
  importRootsText: '',
  excludePrefixesText: '',
})

export default function ProtoSourceEditPage({ mode }: Props) {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const settingsPaths = useSettingsPaths()

  const isEdit = mode === 'edit'
  const sourceQuery = useProtoSource(isEdit && id ? id : null)
  const [created, setCreated] = useState<ProtoSource>()
  /** The source as it is stored; undefined until a new one is saved. */
  const saved = isEdit ? sourceQuery.data : created

  const [sourceType, setSourceType] = useState<ProtoSourceType>('git')
  const [name, setName] = useState('')
  const [repository, setRepository] = useState('')
  const [token, setToken] = useState('')
  const [isTokenRemoved, setIsTokenRemoved] = useState(false)
  const [localPath, setLocalPath] = useState('')
  const [watcherEnabled, setWatcherEnabled] = useState(true)
  const [pendingUpload, setPendingUpload] = useState<PreparedUpload | null>(null)
  // Import Roots, when set, disables auto-detection entirely. Exclude Prefixes
  // drop whole subtrees before resolution, fixing duplicate vendored files.
  const [importRootsText, setImportRootsText] = useState('')
  const [excludePrefixesText, setExcludePrefixesText] = useState('')

  /** The fields as they are stored; other fields on screen are unsaved input. */
  const [savedDraft, setSavedDraft] = useState(EMPTY_DRAFT)

  const [error, setError] = useState<string | null>(null)
  const [localValidate, setLocalValidate] = useState<{ valid: boolean; protoFileCount: number; error?: string } | null>(null)
  const [gitValidate, setGitValidate] = useState<{ valid: boolean; error?: string } | null>(null)
  // Inline compile result so the user can "Save & Compile" right here and see
  // the outcome (counts + diagnostics) without bouncing back to the card.
  const [compileOut, setCompileOut] = useState<CompileOutcome | null>(null)
  const [compileErr, setCompileErr] = useState<string | null>(null)

  const createMutation = useCreateProtoSource()
  const updateMutation = useUpdateProtoSource()
  const validateLocal = useValidateLocalPath()
  const validateRepo = useValidateRepository()
  const refreshMutation = useRefreshSource()
  const isCompiling = refreshMutation.isPending
  const isValidating = validateLocal.isPending || validateRepo.isPending

  const lastHydratedFor = useRef<string | null>(null)
  useEffect(() => {
    const existing = sourceQuery.data
    if (!isEdit || !existing || lastHydratedFor.current === existing.id) return
    lastHydratedFor.current = existing.id
    const stored = {
      sourceType: existing.sourceType,
      name: existing.name,
      repository: existing.repository,
      token: '', // never returned from API
      localPath: existing.localPath || '',
      watcherEnabled: existing.watcherEnabled,
      importRootsText: (existing.importRoots ?? []).join('\n'),
      excludePrefixesText: (existing.excludePrefixes ?? []).join('\n'),
    }
    setSourceType(stored.sourceType)
    setName(stored.name)
    setRepository(stored.repository)
    setToken(stored.token)
    setLocalPath(stored.localPath)
    setWatcherEnabled(stored.watcherEnabled)
    setImportRootsText(stored.importRootsText)
    setExcludePrefixesText(stored.excludePrefixesText)
    setSavedDraft(JSON.stringify(stored))
  }, [isEdit, sourceQuery.data])

  const cleanedImportRoots = useMemo(() => parsePathList(importRootsText), [importRootsText])
  const cleanedExcludePrefixes = useMemo(() => parsePathList(excludePrefixesText), [excludePrefixesText])

  const draft = JSON.stringify({ sourceType, name, repository, token, localPath, watcherEnabled, importRootsText, excludePrefixesText })
  const release = useUnsavedChanges(draft !== savedDraft || isTokenRemoved || pendingUpload !== null)

  const isLoading = createMutation.isPending || updateMutation.isPending
  const saveDisabled =
    isLoading ||
    isValidating ||
    !name.trim() ||
    ((sourceType === 'git' || sourceType === 'bsr') && !repository.trim()) ||
    (sourceType === 'local' && !localPath.trim()) ||
    (sourceType === 'upload' && !saved && !pendingUpload)

  // The result of a save comes below a form that may be taller than the window.
  const result = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (compileOut || compileErr) result.current?.scrollIntoView?.({ block: 'nearest' })
  }, [compileOut, compileErr])

  const handleValidateLocalPath = async () => {
    if (!localPath.trim()) return null
    setLocalValidate(null)
    try {
      const r = await validateLocal.mutateAsync({ path: localPath.trim() })
      setLocalValidate(r)
      return r
    } catch (err) {
      const r = { valid: false, protoFileCount: 0, error: getErrorMessage(err) }
      setLocalValidate(r)
      return r
    }
  }

  /** The token to send: a new one, an empty one to remove the stored, or undefined to leave it as it is. */
  const sentToken = token || (isTokenRemoved ? '' : undefined)

  const handleValidateRepository = async () => {
    if (!repository.trim()) return null
    setGitValidate(null)
    try {
      const r = await validateRepo.mutateAsync({ repository: repository.trim(), token: sentToken, sourceType, sourceId: saved?.id })
      setGitValidate(r)
      return r
    } catch (err) {
      const r = { valid: false, error: getErrorMessage(err) }
      setGitValidate(r)
      return r
    }
  }

  const pathOrRepoChanged =
    !saved ||
    (sourceType === 'local' && localPath !== (saved.localPath || '')) ||
    ((sourceType === 'git' || sourceType === 'bsr') && repository !== saved.repository)

  const validateBeforeSave = async (): Promise<boolean> => {
    if (!pathOrRepoChanged) return true
    if (sourceType === 'local') {
      const result = await handleValidateLocalPath()
      return result?.valid ?? false
    }
    if (sourceType === 'git' || sourceType === 'bsr') {
      const result = await handleValidateRepository()
      return result?.valid ?? false
    }
    return true
  }

  /**
   * Saves without leaving the page, for "Save" and "Save & Compile". Undefined when there is nothing saved, as an uploaded
   * schema did not compile.
   */
  const persist = async (): Promise<string | undefined> => {
    const isRemote = sourceType === 'git' || sourceType === 'bsr'
    let source: ProtoSource | undefined
    if (saved) {
      const data: UpdateProtoSourceRequest = {
        name: name !== saved.name ? name : undefined,
        repository: isRemote && repository !== saved.repository ? repository : undefined,
        token: isRemote ? sentToken : undefined,
        localPath: sourceType === 'local' && localPath !== saved.localPath ? localPath : undefined,
        importRoots: cleanedImportRoots,
        excludePrefixes: cleanedExcludePrefixes,
      }
      source = await updateMutation.mutateAsync({ id: saved.id, data })
    } else {
      const data: CreateProtoSourceRequest = {
        name,
        sourceType,
        ...(isRemote && { repository, token: token || undefined }),
        ...(sourceType === 'local' && { localPath, watcherEnabled }),
        importRoots: cleanedImportRoots,
        excludePrefixes: cleanedExcludePrefixes,
        upload: sourceType === 'upload' ? pendingUpload?.content : undefined,
      }
      const result = await createMutation.mutateAsync(data)
      source = result.source
      if (!source) {
        setCompileOut(result.outcome ?? null)
        return undefined
      }
    }
    if (!isEdit) setCreated(source)
    setIsTokenRemoved(false)
    setSavedDraft(draft)
    return source.id
  }

  /** Clears what the last save said and checks the address; a wrong one gets the focus, with the reason under it. */
  const startSave = async (): Promise<boolean> => {
    setError(null)
    setCompileErr(null)
    setCompileOut(null)
    if (await validateBeforeSave()) return true
    document.getElementById(sourceType === 'local' ? 'localPath' : 'repository')?.focus()
    return false
  }

  const handleSave = async () => {
    if (!(await startSave())) return
    try {
      if (!(await persist())) return
      release()
      navigate(settingsPaths.protoSources)
    } catch (err) {
      setError(isOutcomeUnknown(err) ? describeFailure('save the source', err) : getErrorMessage(err))
    }
  }

  // Save, then compile in place. Compilation errors are diagnostics, not a save
  // failure — they render in the result panel below, the source still saved.
  const handleSaveAndCompile = async () => {
    if (!(await startSave())) return
    try {
      const sourceId = await persist()
      if (sourceId) {
        setCompileOut((await refreshMutation.mutateAsync({ sourceId })).outcome)
      }
    } catch (err) {
      setCompileErr(getErrorMessage(err) || 'Failed to compile')
    }
  }

  if (isEdit && sourceQuery.isLoading) {
    return (
      <div className="flex-1 flex items-center justify-center text-sm text-content-tertiary">Loading…</div>
    )
  }
  if (isEdit && !saved) {
    return (
      <div className="flex-1 flex items-center justify-center text-sm text-content-tertiary">
        Source not found.{' '}
        <Link to={settingsPaths.protoSources} className="ml-1 text-accent hover:underline">Back to Proto Files</Link>
      </div>
    )
  }

  const formColumn = (
    <div className="space-y-5">
      {/* The type of a stored source is final. */}
      <div>
        <span id="source-type" className="block text-sm font-medium text-gray-700 mb-2">Source Type</span>
        {saved ? (
          <Badge variant={TYPE_BADGE[sourceType]} size="sm">{sourceType.toUpperCase()}</Badge>
        ) : (
          <>
            <div role="group" aria-labelledby="source-type" className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {TYPE_OPTIONS.map((opt) => {
                const selected = sourceType === opt.value
                return (
                  <button
                    key={opt.value}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setSourceType(opt.value)}
                    className={`px-3 py-2 rounded-md border text-left transition-all ${
                      selected
                        ? 'border-border-focus bg-accent-light/50'
                        : 'border-border hover:border-border-strong bg-surface-primary'
                    }`}
                  >
                    <div className={`text-sm font-medium ${selected ? 'text-accent-text' : 'text-gray-800'}`}>
                      {opt.label}
                    </div>
                    <div className="text-xs text-content-tertiary mt-0.5">{opt.hint}</div>
                  </button>
                )
              })}
            </div>
            {sourceType !== 'bsr' && (
              <p className="mt-2 text-xs text-amber-700">
                Auto-detects <code>buf.yaml</code>/<code>buf.work.yaml</code> module roots; otherwise infers
                import roots from the import graph. Well-known types (<code>google/protobuf/*</code>) resolve automatically.
              </p>
            )}
          </>
        )}
      </div>

      <div>
        <label htmlFor="name" className="block text-sm font-medium text-gray-700 mb-2">Name *</label>
        <Input
          id="name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g., Core Proto"
          disabled={isLoading}
        />
      </div>

      {(sourceType === 'git' || sourceType === 'bsr') && (
        <>
          <div>
            <label htmlFor="repository" className="block text-sm font-medium text-gray-700 mb-2">
              {sourceType === 'bsr' ? 'Module *' : 'Repository URL *'}
            </label>
            <div className="flex gap-2">
              <div className="flex-1">
                <Input
                  id="repository"
                  value={repository}
                  onChange={(e) => {
                    setRepository(e.target.value)
                    setGitValidate(null)
                  }}
                  placeholder={sourceType === 'bsr' ? 'buf.build/owner/module' : 'https://gitlab.com/org/proto.git'}
                  disabled={isLoading}
                />
              </div>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={handleValidateRepository}
                loading={validateRepo.isPending}
                disabled={!repository.trim() || isLoading}
              >
                Validate
              </Button>
            </div>
            {gitValidate && (
              <div role={gitValidate.valid ? 'status' : 'alert'} className={`mt-2 text-xs px-3 py-2 rounded first-letter:uppercase ${
                gitValidate.valid ? 'bg-status-success-bg text-green-700' : 'bg-status-error-bg text-red-700'
              }`}>
                {gitValidate.valid
                  ? sourceType === 'bsr'
                    ? 'Module is accessible'
                    : 'Repository is accessible'
                  : gitValidate.error || 'Not accessible'}
              </div>
            )}
          </div>
          <SourceTokenField
            sourceType={sourceType}
            saved={saved}
            repository={repository}
            token={token}
            onTokenChange={(value) => {
              setToken(value)
              setGitValidate(null)
            }}
            isRemoved={isTokenRemoved}
            onRemovedChange={(value) => {
              setIsTokenRemoved(value)
              setGitValidate(null)
            }}
            disabled={isLoading}
          />
        </>
      )}

      {sourceType === 'local' && (
        <>
          <div>
            <label htmlFor="localPath" className="block text-sm font-medium text-gray-700 mb-2">Directory Path *</label>
            <div className="flex gap-2">
              <div className="flex-1">
                <Input
                  id="localPath"
                  value={localPath}
                  onChange={(e) => {
                    setLocalPath(e.target.value)
                    setLocalValidate(null)
                  }}
                  placeholder="/path/to/proto/files"
                  disabled={isLoading}
                />
              </div>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={handleValidateLocalPath}
                loading={validateLocal.isPending}
                disabled={!localPath.trim() || isLoading}
              >
                Validate
              </Button>
            </div>
            {localValidate && (
              <div role={localValidate.valid ? 'status' : 'alert'} className={`mt-2 text-xs px-3 py-2 rounded first-letter:uppercase ${
                localValidate.valid ? 'bg-status-success-bg text-green-700' : 'bg-status-error-bg text-red-700'
              }`}>
                {localValidate.valid
                  ? `${plural(localValidate.protoFileCount, '.proto file')} found`
                  : localValidate.error || 'Invalid path'}
              </div>
            )}
          </div>
          {!saved && (
            <div className="flex items-center justify-between">
              <div>
                <span className="text-sm font-medium text-gray-700">Enable File Watcher</span>
                <p className="text-xs text-content-muted mt-0.5">Automatically recompile on file changes</p>
              </div>
              <Toggle checked={watcherEnabled} onChange={setWatcherEnabled} label="Enable File Watcher" />
            </div>
          )}
        </>
      )}

      {sourceType === 'upload' && (
        <div>
          <span className="block text-sm font-medium text-gray-700 mb-2">Schema</span>
          {isEdit ? (
            <p className="text-xs text-content-tertiary">Upload a new version from the source card.</p>
          ) : (
            <SchemaUploadPicker
              onPick={(upload) => {
                setPendingUpload(upload)
                setCompileOut(null)
              }}
              busy={isLoading}
              selected={pendingUpload?.summary}
            />
          )}
        </div>
      )}

      {sourceType !== 'bsr' && (
        <div className="rounded-md border border-border p-3 space-y-4">
          <div className="text-xs font-semibold text-content-secondary uppercase tracking-wide">
            Advanced (optional)
          </div>
          <div>
            <div className="flex items-center justify-between mb-2">
              <label htmlFor="excludePrefixesText" className="block text-sm font-medium text-gray-700">
                Exclude Prefixes
              </label>
              <span className="text-xs text-content-tertiary">{cleanedExcludePrefixes.length}</span>
            </div>
            <textarea
              id="excludePrefixesText"
              value={excludePrefixesText}
              onChange={(e) => setExcludePrefixesText(e.target.value)}
              spellCheck={false}
              className="w-full px-3 py-2 font-mono text-sm text-gray-800 bg-surface-primary border border-border-field rounded-md focus:border-border-focus focus:outline-none resize-y min-h-[60px]"
              disabled={isLoading}
            />
            <p className="mt-1.5 text-xs text-content-tertiary leading-relaxed">
              Path prefixes the compiler skips, relative to the source root, one per line or
              comma-separated. Use them to drop generated or vendored copies that duplicate your{' '}
              <code>.proto</code> files and break the build: <code>pb</code> skips everything under{' '}
              <code>pb/</code>. Leave it empty to compile the whole tree.
            </p>
          </div>
          <div>
            <div className="flex items-center justify-between mb-2">
              <label htmlFor="importRootsText" className="block text-sm font-medium text-gray-700">
                Import Roots
              </label>
              <span className="text-xs text-content-tertiary">{cleanedImportRoots.length}</span>
            </div>
            <textarea
              id="importRootsText"
              value={importRootsText}
              onChange={(e) => setImportRootsText(e.target.value)}
              spellCheck={false}
              className="w-full px-3 py-2 font-mono text-sm text-gray-800 bg-surface-primary border border-border-field rounded-md focus:border-border-focus focus:outline-none resize-y min-h-[60px]"
              disabled={isLoading}
            />
            <p className="mt-1.5 text-xs text-content-tertiary leading-relaxed">
              Directories your <code>import &quot;...&quot;</code> paths start from. Natscope finds them in
              the import graph and any <code>buf.yaml</code>, so leave this empty unless it picks the wrong
              one. Anything you enter turns detection off.
            </p>
          </div>
        </div>
      )}
    </div>
  )

  return (
    <PageFrame
      header={
        <div className="bg-surface-primary border-b border-border px-4 sm:px-6 lg:px-8 py-4 flex items-center gap-3">
          <Link
            to={settingsPaths.protoSources}
            className="text-sm text-content-tertiary hover:text-content-primary flex items-center gap-1"
          >
            ← Back
          </Link>
          <div className="h-5 w-px bg-surface-hover" />
          <h1 className="text-lg font-semibold text-content-primary truncate">
            {isEdit ? 'Edit Proto Source' : 'Add Proto Source'}
          </h1>
        </div>
      }
    >

      <div className="px-4 sm:px-6 lg:px-8 py-6">
        {error && (
          <div className="mb-4">
            <Alert variant="error">{error}</Alert>
          </div>
        )}
        {/* Left column keeps a fixed width across modes so switching source type
            doesn't shift the form; right column stays in layout even when empty. */}
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,640px)_minmax(0,1fr)] gap-6 max-w-7xl">
          <div className="space-y-6">
            {formColumn}
            {/* Inline compile result so the user can iterate on Exclude Prefixes /
                Import Roots without leaving the form. */}
            {(compileOut || compileErr) && (
              <div ref={result} role="alert" className="space-y-2">
                {compileErr && <Alert variant="error">{compileErr}</Alert>}
                {compileOut && (
                  <>
                    {compileOut.valid && (
                      <div className="text-xs px-3 py-2 rounded bg-status-success-bg text-green-700">
                        Compiled: {plural(compileOut.fileDescriptors, 'file descriptor')},{' '}
                        {plural(compileOut.messageTypes, 'message type')}
                      </div>
                    )}
                    {compileOut.diagnostics.length > 0 && (
                      <CompileDiagnosticsList diagnostics={compileOut.diagnostics} />
                    )}
                  </>
                )}
              </div>
            )}
            {/* Action bar pinned to the end of the form column so the user
                doesn't have to chase Save buttons across a wide monitor. */}
            <div className="flex items-center gap-3 pt-4 border-t border-border">
              <SubmitButton onSubmit={handleSave} loading={isLoading} disabled={saveDisabled || isCompiling}>
                {saved ? 'Save Changes' : 'Add Source'}
              </SubmitButton>
              {(sourceType === 'local' || (sourceType === 'upload' && isEdit)) && (
                <SubmitButton
                  variant="secondary"
                  onSubmit={handleSaveAndCompile}
                  loading={isCompiling}
                  disabled={saveDisabled || isLoading}
                >
                  Save &amp; Compile
                </SubmitButton>
              )}
              <Link
                to={settingsPaths.protoSources}
                className="px-3 h-9 inline-flex items-center text-sm text-gray-700 hover:bg-surface-tertiary rounded-md"
              >
                Cancel
              </Link>
            </div>

          </div>
          <div />
        </div>
      </div>
    </PageFrame>
  )
}
