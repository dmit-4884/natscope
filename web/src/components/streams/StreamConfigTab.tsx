import { useState, useMemo } from 'react'
import { useOutletContext, useNavigate } from 'react-router-dom'
import { useConnectionPaths, useConnectionPolicy } from '@/contexts/connection'
import { changedSettings } from '@/api/configChanged'
import { getErrorMessage } from '@/api/errors'
import { Alert, Spinner, StaleNotice } from '@/components/ui'
import ErrorAlert from '@/components/ui/ErrorAlert'
import { useStreamDetail, useUpdateStream, useDeleteStream, usePurgeStream, useSealStream } from '@/contexts/streams'
import { useRebasedEdit } from '@/hooks/useRebasedEdit'
import { useStreamEditDraft } from '@/stores/drafts/editorDrafts'
import { useRefusal } from '@/components/common/forms/useRefusal'
import type { StreamPurgeRequest } from '@/types/management'
import type { StreamConfig, StreamConfigPatch } from '@/types/nats'
import { EditNotice } from '../common/EditNotice'
import { fieldLabel } from '../common/forms/fields'
import type { StreamViewOutletContext } from './StreamView'
import StreamNotFoundState from './StreamNotFoundState'
import { isStreamNotFound } from './streamErrors'
import { StreamConfigEditor } from './config/StreamConfigEditor'
import { StreamConfigView } from './config/StreamConfigView'
import { StreamConfirmDialog, type StreamConfirmType } from './config/StreamConfirmDialog'
import { StreamUpdateReview } from './config/StreamUpdateReview'
import { STREAM_FIELDS } from './config/streamFields'
import { applyStreamPatch, asStored, streamIssues, streamPatch, withoutServerMetadata } from './config/streamRules'

interface Review {
  patch: StreamConfigPatch
  current: StreamConfig
  next: StreamConfig
  expectedInfo?: string
}

const labelOf = (key: string) => fieldLabel(STREAM_FIELDS, key)

export default function StreamConfigTab() {
  const { scope, connectionId, streamName } = useOutletContext<StreamViewOutletContext>()
  const navigate = useNavigate()

  const paths = useConnectionPaths()

  const { value: editorState, editedAt, patch: setEditorState, clear: endEdit } = useStreamEditDraft(scope)
  const { isEditing, editorMode, formDraft, formBase, jsonText } = editorState

  // Ephemeral modals stay local.
  /** What the user confirms: exactly this goes to the server, along with the configuration it was compared to. */
  const [review, setReview] = useState<Review | null>(null)
  const [confirmAction, setConfirmAction] = useState<StreamConfirmType | null>(null)

  const { data: streamDetail, isLoading, error, refetch, isFetching } = useStreamDetail(streamName, connectionId)

  const { readOnly } = useConnectionPolicy()
  const updateStream = useUpdateStream(connectionId)
  const deleteStream = useDeleteStream(connectionId)
  const purgeStream = usePurgeStream(connectionId)
  const sealStream = useSealStream(connectionId)

  // Seed the form draft on entering edit mode if no draft exists yet.
  const current = useMemo(() => (streamDetail ? withoutServerMetadata(streamDetail.config) : null), [streamDetail])
  const [isTextBroken, setIsTextBroken] = useState(jsonText !== null)
  const edit = useRebasedEdit({ isEditing, formDraft, formBase, current, editedAt, onChange: setEditorState, isTextBroken })

  const formValue = formDraft
  const refusal = useRefusal(STREAM_FIELDS, formValue)

  const handleCancelEdit = () => {
    endEdit()
    setReview(null)
  }

  const pendingUpdate = useMemo((): Review | null => {
    if (!formValue || !formBase || !streamDetail) return null
    const patch = streamPatch(formBase, formValue)
    return {
      patch,
      current: asStored(streamDetail.config),
      next: applyStreamPatch(streamDetail.config, patch),
      expectedInfo: streamDetail.raw_json,
    }
  }, [formValue, formBase, streamDetail])

  const hasChanges = !!pendingUpdate && Object.keys(pendingUpdate.patch).length > 0

  const handleUpdate = async ({ patch, expectedInfo }: Review) => {
    try {
      await updateStream.mutateAsync({ name: streamName, config: patch, expectedInfo })
      handleCancelEdit()
      refetch()
    } catch (error) {
      // Toasted by the mutation hook. The form shows the new values next to the edit.
      if (changedSettings(error) || refusal.report(error)) setReview(null)
    }
  }

  const handleConfirmAction = async (purgeOptions?: StreamPurgeRequest) => {
    if (!confirmAction) return
    try {
      if (confirmAction === 'delete') {
        await deleteStream.mutateAsync(streamName)
        navigate(paths.streams)
      } else if (confirmAction === 'purge') {
        await purgeStream.mutateAsync({ name: streamName, options: purgeOptions })
      } else if (confirmAction === 'seal') {
        await sealStream.mutateAsync(streamName)
      }
      setConfirmAction(null)
      refetch()
    } catch {
      /* toasted by the mutation hook */
    }
  }

  if (isStreamNotFound(error)) {
    return (
      <div className="flex-1 flex items-center justify-center">
        <StreamNotFoundState streamName={streamName} />
      </div>
    )
  }
  if (isLoading) {
    return (
      <div className="flex-1 flex items-center justify-center">
        <Spinner size="lg" />
      </div>
    )
  }
  if (!streamDetail) {
    return (
      <div className="flex-1 flex items-center justify-center p-4">
        <ErrorAlert message={`Failed to load stream: ${getErrorMessage(error)}`} onRetry={refetch} />
      </div>
    )
  }

  // JSON-edit view fills the viewport (flex lets children grow); form/read-only
  // use a scrollable overflow-auto container.
  const isJsonEdit = isEditing && editorMode === 'json'
  const innerClass = isJsonEdit
    ? 'flex-1 flex flex-col min-h-0 overflow-hidden'
    : 'flex-1 overflow-auto'

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
      <StaleNotice error={error} className="m-3 mb-0" />
      <div className={innerClass}>
        {isEditing && formValue && formBase && !readOnly ? (
          <StreamConfigEditor
            editorMode={editorMode}
            onModeChange={(m) => setEditorState({ editorMode: m })}
            value={formValue}
            onChange={(v) => setEditorState({ formDraft: v })}
            stored={formBase}
            issues={streamIssues(formValue, formBase)}
            refusals={refusal.atField}
            isSaving={updateStream.isPending}
            hasChanges={hasChanges}
            notice={
              <>
                <EditNotice edit={edit} noun="stream" hasChanges={hasChanges} labelOf={labelOf} />
                {refusal.message && (!refusal.field || editorMode === 'json') && (
                  <Alert variant="error" title="NATS refused the change">{refusal.message}</Alert>
                )}
              </>
            }
            onTextBroken={setIsTextBroken}
            brokenText={jsonText}
            onBrokenText={(text) => setEditorState({ jsonText: text })}
            onCancel={handleCancelEdit}
            onSave={() => setReview(pendingUpdate)}
          />
        ) : (
          <StreamConfigView
            streamDetail={streamDetail}
            isFetching={isFetching}
            onRefetch={() => refetch()}
            onStartEdit={() => setEditorState({ isEditing: true })}
            onPurge={() => setConfirmAction('purge')}
            onSeal={() => setConfirmAction('seal')}
            onDelete={() => setConfirmAction('delete')}
            readOnly={readOnly}
          />
        )}
      </div>

      {confirmAction && (
        <StreamConfirmDialog
          type={confirmAction}
          connectionId={connectionId}
          stream={streamDetail}
          onCancel={() => setConfirmAction(null)}
          onConfirm={handleConfirmAction}
        />
      )}

      {review && (
        <StreamUpdateReview
          connectionId={connectionId}
          streamName={streamName}
          {...review}
          onClose={() => setReview(null)}
          onConfirm={() => handleUpdate(review)}
          isLoading={updateStream.isPending}
        />
      )}
    </div>
  )
}
