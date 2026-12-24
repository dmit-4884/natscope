import { useState } from 'react'
import { DestructiveConfirm, RowActionButton, Toggle } from '@/components/ui'
import Tooltip from '@/components/common/Tooltip'
import { useMappingItems } from '@/contexts/mappings'
import {
  useDeleteProtoSource,
  useSourceRefs,
  useSelectSourceRef,
  useSetSourceEnabled,
  useSetWatcher,
  useRefreshSource,
  useUploadSchema,
} from '@/contexts/proto'
import type { ProtoSource, ProtoSourceType, CompileOutcome } from '@/api/protoSources'
import { plural } from '@/utils/plural'
import { ProtoSourceRefFooter } from './ProtoSourceRefFooter'
import { ProtoSourceLocalFooter } from './ProtoSourceLocalFooter'
import { ProtoSourceUploadFooter } from './ProtoSourceUploadFooter'
import { SourceBuildState } from './SourceBuildState'
import type { PreparedUpload } from './schemaUpload'
import { watchState, type WatchState } from './watchState'

const BUSY_TEXT: Record<ProtoSourceType, string> = {
  git: 'Fetching and compiling…',
  bsr: 'Downloading the schema…',
  local: 'Compiling…',
  upload: 'Compiling…',
}

const WATCH_LOOK: Record<WatchState, { label: string; tip: string; className: string }> = {
  on: { label: 'watching', tip: 'A saved .proto file is compiled at once', className: 'bg-status-success-bg text-emerald-700' },
  off: { label: 'watcher off', tip: 'Changed files are compiled when you press Compile now', className: 'bg-surface-tertiary text-content-tertiary' },
  failed: { label: 'not watching', tip: 'The watcher is on, but changes go unnoticed. The reason is below', className: 'bg-status-warning-light text-amber-700' },
}

const TYPE_BADGE_CONFIG: Record<ProtoSourceType, { bg: string; text: string; label: string }> = {
  git: { bg: 'bg-accent-muted', text: 'text-accent-text', label: 'Git' },
  local: { bg: 'bg-status-warning-light', text: 'text-amber-700', label: 'Local' },
  upload: { bg: 'bg-status-success-light', text: 'text-green-700', label: 'Upload' },
  bsr: { bg: 'bg-accent-muted', text: 'text-accent-text', label: 'BSR' },
}

interface ProtoSourceCardProps {
  source: ProtoSource
  onEdit: (source: ProtoSource) => void
}

export default function ProtoSourceCard({ source, onEdit }: ProtoSourceCardProps) {
  const [showConfirmDelete, setShowConfirmDelete] = useState(false)
  const [showRefPicker, setShowRefPicker] = useState(false)
  const [outcome, setOutcome] = useState<CompileOutcome | null>(null)

  const deleteMutation = useDeleteProtoSource()
  const selectMutation = useSelectSourceRef()
  const enabledMutation = useSetSourceEnabled()
  const watcherMutation = useSetWatcher()
  const refreshMutation = useRefreshSource()
  const uploadMutation = useUploadSchema()
  const {
    data: refs = [],
    isLoading: isLoadingRefs,
    error: refsError,
    refetch: refetchRefs,
  } = useSourceRefs(showRefPicker && (source.sourceType === 'git' || source.sourceType === 'bsr') ? source.id : null)

  const handleDelete = async () => {
    try {
      await deleteMutation.mutateAsync({ id: source.id })
    } catch {
      /* toasted globally */
    } finally {
      setShowConfirmDelete(false)
    }
  }

  const handleSelectRef = async (ref: string) => {
    if (!ref) return
    setOutcome(null)
    try {
      const result = await selectMutation.mutateAsync({ sourceId: source.id, ref })
      setOutcome(result.outcome)
      if (result.outcome.valid) setShowRefPicker(false)
    } catch {
      /* toasted globally */
    }
  }

  const handleRefresh = async () => {
    setOutcome(null)
    try {
      const result = await refreshMutation.mutateAsync({ sourceId: source.id })
      setOutcome(result.outcome)
      return result.outcome
    } catch {
      return undefined
    }
  }

  const handleUpload = async (upload: PreparedUpload) => {
    setOutcome(null)
    try {
      const result = await uploadMutation.mutateAsync({ sourceId: source.id, content: upload.content })
      setOutcome(result.outcome)
      return result.outcome
    } catch {
      return undefined
    }
  }

  const handleToggleEnabled = async (enabled: boolean) => {
    try {
      await enabledMutation.mutateAsync({ sourceId: source.id, enabled })
    } catch {
      /* toasted globally */
    }
  }

  const handleToggleWatcher = async (enabled: boolean) => {
    try {
      await watcherMutation.mutateAsync({ sourceId: source.id, enabled })
    } catch {
      /* toasted globally */
    }
  }

  const watch = watchState(source)
  const isBusy = selectMutation.isPending || refreshMutation.isPending || uploadMutation.isPending
  const buildState = <SourceBuildState source={source} busyText={BUSY_TEXT[source.sourceType]} isBusy={isBusy} outcome={outcome} />
  const typeBadge = TYPE_BADGE_CONFIG[source.sourceType]
  const isDisabled = !source.enabled
  const repoDisplayName =
    source.sourceType === 'git' || source.sourceType === 'bsr'
      ? source.repository.replace(/^https?:\/\//, '').replace(/\.git$/, '')
      : undefined

  return (
    <div
      data-testid="proto-source-card"
      className={`bg-surface-primary border rounded-lg transition-all border-border hover:border-border-strong hover:shadow-sm ${
        isDisabled ? 'opacity-60' : ''
      }`}
    >
      <div className="p-3">
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h4 className="text-sm font-medium truncate text-content-primary">{source.name}</h4>
              <span
                className={`inline-flex items-center px-1.5 py-0.5 rounded text-2xs font-medium ${typeBadge.bg} ${typeBadge.text}`}
              >
                {typeBadge.label}
              </span>
              {source.sourceType === 'local' && source.enabled && (
                <Tooltip content={WATCH_LOOK[watch].tip}>
                  <span
                    data-testid="watch-state"
                    className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-2xs font-medium ${WATCH_LOOK[watch].className}`}
                  >
                    <span aria-hidden="true" className={`w-1 h-1 rounded-full bg-current ${watch === 'on' ? 'animate-pulse' : ''}`} />
                    {WATCH_LOOK[watch].label}
                  </span>
                </Tooltip>
              )}
            </div>
            {repoDisplayName && (
              <p className="text-xs text-content-muted truncate mt-0.5" title={source.repository}>
                {repoDisplayName}
              </p>
            )}
            {source.sourceType === 'local' && source.localPath && (
              <p className="text-xs text-content-muted truncate mt-0.5 font-mono" title={source.localPath}>
                {source.localPath}
              </p>
            )}
            {source.secretsMissing && (
              <p className="text-xs text-status-error-text mt-1">
                The access token of this source is lost, so Natscope does not refresh it. Edit the source to enter the token again.
              </p>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <Toggle
              checked={source.enabled}
              onChange={handleToggleEnabled}
              disabled={enabledMutation.isPending}
              size="xs"
              label={`Enable ${source.name}`}
            />
            <RowActionButton
              kind="edit"
              onClick={() => onEdit(source)}
              label={`Edit source ${source.name}`}
              title="Edit source"
            />
            <RowActionButton
              kind="delete"
              onClick={() => setShowConfirmDelete(true)}
              label={`Delete source ${source.name}`}
              title="Delete source"
            />
          </div>
        </div>

        {/* Type-specific footer */}
        <div className="mt-3 pt-3 border-t border-gray-100">
          {(source.sourceType === 'git' || source.sourceType === 'bsr') && (
            <ProtoSourceRefFooter
              registry={source.sourceType}
              selectedRef={source.selectedRef}
              activeSchema={source.activeSchema}
              showPicker={showRefPicker}
              onTogglePicker={() => setShowRefPicker((v) => !v)}
              refs={refs}
              isLoadingRefs={isLoadingRefs}
              refsError={refsError as Error | null}
              onRetryRefs={() => void refetchRefs()}
              onSelectRef={(ref) => void handleSelectRef(ref)}
              onRefresh={() => void handleRefresh()}
              isBusy={isBusy || !!source.building}
            >
              {buildState}
            </ProtoSourceRefFooter>
          )}

          {source.sourceType === 'local' && (
            <ProtoSourceLocalFooter
              localPath={source.localPath}
              watcherEnabled={source.watcherEnabled}
              watch={watch}
              watchProblem={source.watchProblem}
              onCompile={() => void handleRefresh()}
              onToggleWatcher={handleToggleWatcher}
              isCompiling={refreshMutation.isPending}
              isWatcherPending={watcherMutation.isPending}
              detectedRoots={source.lastCompile?.roots}
              rootsOrigin={source.lastCompile?.rootsOrigin}
            >
              {buildState}
            </ProtoSourceLocalFooter>
          )}

          {source.sourceType === 'upload' && (
            <ProtoSourceUploadFooter
              activeSchema={source.activeSchema}
              onUpload={handleUpload}
              isUploading={uploadMutation.isPending}
            >
              {buildState}
            </ProtoSourceUploadFooter>
          )}
        </div>
      </div>

      <DestructiveConfirm
        isOpen={showConfirmDelete}
        title="Delete proto source"
        description={<DeleteWarning source={source} />}
        onCancel={() => setShowConfirmDelete(false)}
        onConfirm={handleDelete}
      />
    </div>
  )
}

const LISTED_MAPPINGS = 5

function DeleteWarning({ source }: { source: ProtoSource }) {
  const { data: mappings, isLoading } = useMappingItems()
  const used = (mappings ?? []).filter((m) => m.sourceId === source.id)
  const pinned = used.filter((m) => m.pinnedFingerprint).length
  return (
    <div className="space-y-2">
      <p>
        Delete <strong className="break-all">{source.name}</strong> with every schema version it has stored
        {pinned > 0 && `, also ${pinned === 1 ? 'the one a mapping is' : `those ${pinned} mappings are`} pinned to`}? This cannot be undone.
      </p>
      {used.length > 0 && (
        <>
          <p>
            {plural(used.length, 'mapping')} {used.length === 1 ? 'uses' : 'use'} it. Messages on{' '}
            {used.length === 1 ? 'this subject' : 'these subjects'} will show as bytes:
          </p>
          <ul className="list-disc pl-5 font-mono text-xs">
            {used.slice(0, LISTED_MAPPINGS).map((m) => (
              <li key={m.id} className="break-all">
                {m.pattern}
              </li>
            ))}
            {used.length > LISTED_MAPPINGS && <li>and {used.length - LISTED_MAPPINGS} more</li>}
          </ul>
        </>
      )}
      {!mappings && <p>{isLoading ? 'Counting the mappings that use it…' : 'The mappings did not load, so it is unknown which of them use it.'}</p>}
      {mappings && used.length === 0 && <p>No mapping uses it.</p>}
    </div>
  )
}
