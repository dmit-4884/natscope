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
import type { StreamPurgeRequest, StreamUpdateRequest } from '@/types/management'
import ConfigDiffModal from '../common/ConfigDiffModal'
import { EditNotice } from '../common/EditNotice'
import type { StreamViewOutletContext } from './StreamView'
import StreamNotFoundState from './StreamNotFoundState'
import { isStreamNotFound } from './streamErrors'
import { StreamConfigEditor } from './config/StreamConfigEditor'
import { StreamConfigView } from './config/StreamConfigView'
import { StreamConfirmDialog, type StreamConfirmType } from './config/StreamConfirmDialog'
import { streamToConfig } from './config/streamConfigUtils'
import { applyStreamUpdate, buildStreamUpdatePayload, getIgnoredUpdateKeys, streamFieldLabel, toStreamUpdateRequest } from './config/streamFieldDefinitions'

interface Review {
  update: StreamUpdateRequest
  current: StreamUpdateRequest
  next: StreamUpdateRequest
  /** Changed fields that an existing stream does not take. */
  ignoredKeys: string[]
  expectedInfo?: string
}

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
  const current = useMemo(() => (streamDetail ? streamToConfig(streamDetail) : null), [streamDetail])
  const [isTextBroken, setIsTextBroken] = useState(jsonText !== null)
  const edit = useRebasedEdit({ isEditing, formDraft, formBase, current, editedAt, onChange: setEditorState, isTextBroken })

  const formValue = formDraft

  const handleCancelEdit = () => {
    endEdit()
    setReview(null)
  }

  const pendingUpdate = useMemo((): Review | null => {
    if (!formValue || !formBase || !streamDetail) return null
    const update = toStreamUpdateRequest(buildStreamUpdatePayload(formBase), buildStreamUpdatePayload(formValue))
    const current = buildStreamUpdatePayload(streamToConfig(streamDetail))
    return {
      update,
      current,
      next: applyStreamUpdate(current, update),
      ignoredKeys: getIgnoredUpdateKeys(formBase, formValue),
      expectedInfo: streamDetail.raw_json,
    }
  }, [formValue, formBase, streamDetail])

  const hasChanges = !!pendingUpdate && (Object.keys(pendingUpdate.update).length > 0 || pendingUpdate.ignoredKeys.length > 0)

  const handleUpdate = async ({ update, expectedInfo }: Review) => {
    try {
      await updateStream.mutateAsync({ name: streamName, config: update, expectedInfo })
      handleCancelEdit()
      refetch()
    } catch (error) {
      // Toasted by the mutation hook. The form shows the new values next to the edit.
      if (changedSettings(error)) setReview(null)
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
        {isEditing && formValue && !readOnly ? (
          <StreamConfigEditor
            editorMode={editorMode}
            onModeChange={(m) => setEditorState({ editorMode: m })}
            value={formValue}
            onChange={(v) => setEditorState({ formDraft: v })}
            originalValue={formBase}
            isSaving={updateStream.isPending}
            hasChanges={hasChanges}
            notice={<EditNotice edit={edit} noun="stream" hasChanges={hasChanges} labelOf={streamFieldLabel} />}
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
          streamName={streamName}
          state={streamDetail.state}
          onCancel={() => setConfirmAction(null)}
          onConfirm={handleConfirmAction}
        />
      )}

      {review && (
        <ConfigDiffModal
          isOpen
          onClose={() => setReview(null)}
          onConfirm={() => handleUpdate(review)}
          title="Confirm Stream Configuration Changes"
          description={`Review the changes to the stream "${streamName}" before applying them.`}
          originalConfig={review.current}
          newConfig={review.next}
          notice={
            review.ignoredKeys.length > 0 ? (
              <Alert variant="warning" title="Some edits cannot be applied">
                <span className="font-mono">{review.ignoredKeys.join(', ')}</span> cannot be changed on an
                existing stream, so {review.ignoredKeys.length > 1 ? 'those edits are' : 'that edit is'} dropped
                on save. Recreate the stream to apply {review.ignoredKeys.length > 1 ? 'them' : 'it'}.
              </Alert>
            ) : undefined
          }
          isLoading={updateStream.isPending}
        />
      )}
    </div>
  )
}
