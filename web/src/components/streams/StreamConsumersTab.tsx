import { useCallback, useState, useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { useLocation, useNavigate, useOutletContext, useSearchParams } from 'react-router-dom'
import { NS_PER_MS } from '@/utils/duration'
import type { ConsumerInfo, Message } from '@/types/nats'
import type { ConsumerCreateRequest, ConsumerUpdateRequest } from '@/types/management'
import { changedSettings } from '@/api/configChanged'
import {
  useConsumers,
  useCreateConsumer,
  useUpdateConsumer,
  useDeleteConsumer,
  usePauseConsumer,
  useResumeConsumer,
  useResetConsumer,
  useUnpinConsumer,
  useStreamDetail,
} from '@/contexts/streams'
import { Button, EmptyState, PlusIcon, SkeletonRows, UsersIcon } from '@/components/ui'
import { useConnectionPaths, useConnectionPolicy, useServerCapabilities } from '@/contexts/connection'
import { useConfirmation } from '@/contexts/settings'
import { isCurrentAddress } from '@/hooks/isCurrentAddress'
import { useRebasedEdit } from '@/hooks/useRebasedEdit'
import { useConsumerEditDraft } from '@/stores/drafts/editorDrafts'
import { openMessage } from '@/stores/drafts/messagesView'
import { stableJson } from '@/utils/stableJson'
import { useRefusal } from '../common/forms/useRefusal'
import { toSelectedHistoryMessage } from '../messages/unified/selectedMessage'
import { BackToList } from '../common/BackToList'
import ConfigDiffModal from '../common/ConfigDiffModal'
import { EditNotice } from '../common/EditNotice'
import { useLeave } from '../common/unsavedChanges'
import { messageLink } from './messageLink'
import type { StreamViewOutletContext } from './StreamView'
import { ConsumerList } from './consumers/ConsumerList'
import { ConsumerEditor } from './consumers/ConsumerEditor'
import { ConsumerView } from './consumers/ConsumerView'
import { ConsumerConfirmDialog, DEFAULT_PAUSE_NS, type ConsumerConfirmAction } from './consumers/ConsumerConfirmDialog'
import { CONSUMER_FIELDS } from './consumers/consumerFields'
import {
  applyConsumerPatch,
  cleanConsumer,
  consumerIssuesOf,
  consumerPatch,
  consumerSettings,
  consumerWarnings,
  NEW_CONSUMER,
  storedConsumer,
} from './consumers/consumerRules'
import { consumerIssues } from './consumers/consumerHealth'
import { ConsumerPosition } from './consumers/ConsumerPosition'

const NO_CONSUMERS: ConsumerInfo[] = []

interface Review {
  name: string
  update: ConsumerUpdateRequest
  current: ConsumerCreateRequest
  next: ConsumerCreateRequest
  expectedInfo?: string
}

export default function StreamConsumersTab() {
  const { scope, connectionId, streamName } = useOutletContext<StreamViewOutletContext>()

  const paths = useConnectionPaths()

  const { value: editorState, editedAt, patch: setEditorState } = useConsumerEditDraft(scope)
  const { selectedName, searchQuery, isCreating, isEditing, editorMode, formDraft, formBase, jsonText } = editorState

  // Ephemeral modals stay local — they should never survive a route change.
  /** What the user confirms: exactly this goes to the server, along with the configuration it was compared to. */
  const [review, setReview] = useState<Review | null>(null)
  const [confirmAction, setConfirmAction] = useState<ConsumerConfirmAction | null>(null)

  const {
    data: consumers = NO_CONSUMERS,
    isLoading,
    error: consumersError,
    isLoadingError,
    refetch,
    isFetching,
    dataUpdatedAt,
  } = useConsumers(connectionId, streamName)
  const { data: streamDetail } = useStreamDetail(streamName, connectionId)
  const issues = useMemo(
    () => Object.fromEntries(consumers.map((c) => [c.name, consumerIssues(c, streamDetail, dataUpdatedAt)])),
    [consumers, streamDetail, dataUpdatedAt],
  )

  const selectedConsumer = useMemo<ConsumerInfo | null>(() => {
    if (!selectedName) return null
    return consumers.find((c) => c.name === selectedName) ?? null
  }, [consumers, selectedName])

  const formValue = formDraft ?? NEW_CONSUMER
  const refusal = useRefusal(CONSUMER_FIELDS, formDraft)
  const setFormValue = (next: typeof formValue) => setEditorState({ formDraft: next })

  const update = useMemo(
    () => (formDraft && formBase && isEditing ? consumerPatch(formBase, formDraft) : null),
    [formDraft, formBase, isEditing],
  )
  const pendingUpdate = useMemo((): Review | null => {
    if (!update || !selectedConsumer) return null
    const current = consumerSettings(selectedConsumer)
    return { name: selectedConsumer.name, update, current: storedConsumer(current), next: applyConsumerPatch(current, update), expectedInfo: selectedConsumer.raw_json }
  }, [update, selectedConsumer])
  const hasChanges = !!update && Object.keys(update).length > 0

  const leave = useLeave()
  const draftChanged = isCreating
    ? !!formDraft && stableJson(formDraft) !== stableJson(NEW_CONSUMER)
    : hasChanges
  const leaveDraft = (action: () => void) => leave(action, draftChanged)
  const showConsumer = (name: string | null) =>
    setEditorState({ selectedName: name, isCreating: false, isEditing: false, editorMode: 'form', formDraft: null, formBase: null })
  const startCreating = () =>
    setEditorState({ isCreating: true, isEditing: false, editorMode: 'form', selectedName: null, formDraft: null, formBase: null })

  const navigate = useNavigate()
  const location = useLocation()
  const [searchParams, setSearchParams] = useSearchParams()
  const requestedConsumer = searchParams.get('consumer')
  const handledLink = useRef<string | null>(null)
  const openLink = (name: string) => {
    if (name === selectedName && isEditing) return
    leaveDraft(() => showConsumer(name))
  }
  const latestOpenLink = useRef(openLink)
  useLayoutEffect(() => {
    latestOpenLink.current = openLink
  })
  useEffect(() => {
    if (!requestedConsumer) {
      handledLink.current = null
      return
    }
    if (handledLink.current === requestedConsumer || !isCurrentAddress(location)) return
    handledLink.current = requestedConsumer
    latestOpenLink.current(requestedConsumer)
    setSearchParams(
      (params) => {
        params.delete('consumer')
        return params
      },
      { replace: true },
    )
  }, [requestedConsumer, location, setSearchParams])

  const showMessage = (message: Message) => {
    openMessage(scope, toSelectedHistoryMessage(message))
    navigate(paths.stream(streamName, 'messages', { msg: messageLink(message) ?? undefined }))
  }

  const { readOnly } = useConnectionPolicy()
  const createConsumer = useCreateConsumer(connectionId, streamName)
  const updateConsumer = useUpdateConsumer(connectionId, streamName)
  const deleteConsumer = useDeleteConsumer(connectionId, streamName)
  const pauseConsumer = usePauseConsumer(connectionId, streamName)
  const resumeConsumer = useResumeConsumer(connectionId, streamName)
  const resetConsumer = useResetConsumer(connectionId, streamName)
  const unpinConsumer = useUnpinConsumer(connectionId, streamName)

  const { unsupportedReason } = useServerCapabilities(connectionId)
  const pauseUnsupportedReason = unsupportedReason('consumerPause')
  const resetUnsupportedReason = unsupportedReason('consumerReset')
  const unpinUnsupportedReason = unsupportedReason('priorityGroups')

  const deleteConfirmation = useConfirmation('deleteConsumer')

  const performDeleteConsumer = async (consumer: ConsumerInfo): Promise<void> => {
    try {
      await deleteConsumer.mutateAsync(consumer.name)
      if (selectedName === consumer.name) {
        setEditorState({ selectedName: null, isEditing: false, formDraft: null, formBase: null })
      }
    } catch {
      /* toasted by the mutation hook */
    }
  }

  const requestDeleteConsumer = (consumer: ConsumerInfo) => {
    if (!deleteConfirmation.enabled) {
      void performDeleteConsumer(consumer)
      return
    }
    setConfirmAction({ type: 'delete', consumer })
  }

  // The list may be older than the link or the name in the draft, so it is asked once more before the consumer counts as gone.
  const [missing, setMissing] = useState<string | null>(null)
  const isAbsent = !!selectedName && !isLoading && !selectedConsumer
  const checkAbsent = useCallback((name: string) => void refetch().finally(() => setMissing(name)), [refetch])
  useEffect(() => {
    if (isAbsent && missing !== selectedName) checkAbsent(selectedName)
  }, [isAbsent, missing, selectedName, checkAbsent])

  const createAgain = () =>
    setEditorState({ isCreating: true, isEditing: false, selectedName: null, formDraft: { ...formValue, name: selectedName ?? '' }, formBase: null })

  useEffect(() => {
    if (isCreating && !formDraft) setEditorState({ formDraft: NEW_CONSUMER })
  }, [isCreating, formDraft, setEditorState])

  const currentConfig = useMemo(() => (selectedConsumer ? consumerSettings(selectedConsumer) : null), [selectedConsumer])
  const [isTextBroken, setIsTextBroken] = useState(jsonText !== null)
  const edit = useRebasedEdit({
    isEditing,
    formDraft,
    formBase,
    current: currentConfig,
    editedAt,
    onChange: setEditorState,
    isTextBroken,
  })

  const handleCreate = async () => {
    try {
      const created = await createConsumer.mutateAsync(cleanConsumer(formValue))
      setEditorState({ isCreating: false, formDraft: null, selectedName: created.name })
    } catch (error) {
      refusal.report(error) // toasted by the mutation hook too
    }
  }

  const handleUpdate = async ({ name, update, expectedInfo }: Review) => {
    try {
      await updateConsumer.mutateAsync({ name, config: update, expectedInfo })
      setReview(null)
      setEditorState({ isEditing: false, formDraft: null, formBase: null })
    } catch (error) {
      // Toasted by the mutation hook. The form shows the new values next to the edit.
      if (changedSettings(error) || refusal.report(error)) setReview(null)
    }
  }

  const handleConfirmAction = async () => {
    if (!confirmAction) return
    if (confirmAction.type === 'delete') {
      await performDeleteConsumer(confirmAction.consumer)
    } else if (confirmAction.type === 'pause') {
      const pauseUntil = new Date(Date.now() + (confirmAction.pauseNs ?? DEFAULT_PAUSE_NS) / NS_PER_MS)
      try {
        await pauseConsumer.mutateAsync({
          name: confirmAction.consumer.name,
          pauseUntil,
        })
      } catch {
        /* toasted by the mutation hook */
      }
    } else if (confirmAction.type === 'reset') {
      try {
        await resetConsumer.mutateAsync({
          name: confirmAction.consumer.name,
          sequence: confirmAction.resetSequence ?? undefined,
        })
      } catch {
        /* toasted by the mutation hook */
      }
    }
    setConfirmAction(null)
  }

  const handleResume = async (consumer: ConsumerInfo) => {
    try {
      await resumeConsumer.mutateAsync(consumer.name)
    } catch {
      /* toasted by the mutation hook */
    }
  }

  const detailOpen = isCreating || !!selectedName
  const editorProps = {
    issues: consumerIssuesOf(formValue, {
      stored: isCreating ? null : formBase,
      taken: consumers.map((c) => c.name),
      prioritizedUnsupported: unsupportedReason('priorityPrioritized'),
    }),
    refusals: refusal.atField,
    warnings: consumerWarnings(formValue, streamDetail, isCreating),
  }

  return (
    <div className="flex-1 flex min-h-0 h-full">
      <ConsumerList
        detailOpen={detailOpen}
        streamName={streamName}
        consumers={consumers}
        selectedName={selectedName}
        searchQuery={searchQuery}
        onSearchChange={(q) => setEditorState({ searchQuery: q })}
        isLoading={isLoading}
        isFetching={isFetching}
        error={consumersError}
        isMissing={isLoadingError}
        onRefetch={() => refetch()}
        onSelect={(consumer) => leaveDraft(() => showConsumer(consumer.name))}
        onCreate={readOnly ? undefined : () => leaveDraft(startCreating)}
        issues={issues}
        readAt={dataUpdatedAt}
      />

      <div className={`flex-1 flex-col min-h-0 min-w-0 md:flex ${detailOpen ? 'flex' : 'hidden'}`}>
        <BackToList
          label="All consumers"
          onBack={() => leaveDraft(() => showConsumer(null))}
        />
        {isCreating && !readOnly ? (
          <ConsumerEditor
            title="Create New Consumer"
            subtitle={`Create a consumer for stream "${streamName}"`}
            mode={editorMode}
            onModeChange={(m) => setEditorState({ editorMode: m })}
            brokenText={jsonText}
            onBrokenText={(text) => setEditorState({ jsonText: text })}
            value={formValue}
            onChange={setFormValue}
            stored={null}
            isSaving={createConsumer.isPending}
            onCancel={() => setEditorState({ isCreating: false, formDraft: null, formBase: null })}
            onCreate={handleCreate}
            {...editorProps}
          />
        ) : isLoading || (isAbsent && missing !== selectedName && !isLoadingError) ? (
          <SkeletonRows count={6} rowClassName="h-10" className="p-6" />
        ) : selectedConsumer ? (
          isEditing && !readOnly ? (
            <ConsumerEditor
              title={selectedConsumer.name}
              subtitle="Edit consumer configuration"
              mode={editorMode}
              onModeChange={(m) => setEditorState({ editorMode: m })}
              brokenText={jsonText}
              onBrokenText={(text) => setEditorState({ jsonText: text })}
              value={formValue}
              onChange={setFormValue}
              stored={formBase ?? currentConfig}
              hasChanges={hasChanges}
              isSaving={updateConsumer.isPending}
              onTextBroken={setIsTextBroken}
              notice={<EditNotice edit={edit} noun="consumer" hasChanges={hasChanges} />}
              onCancel={() => {
                setEditorState({ isEditing: false, editorMode: 'form', formDraft: null, formBase: null })
              }}
              onShowDiff={() => setReview(pendingUpdate)}
              {...editorProps}
            />
          ) : (
            <ConsumerView
              consumer={selectedConsumer}
              streamName={streamName}
              isFetching={isFetching}
              onRefetch={() => refetch()}
              onEdit={() => setEditorState({ isEditing: true })}
              onPause={() =>
                setConfirmAction({
                  type: 'pause',
                  consumer: selectedConsumer,
                })
              }
              onResume={() => handleResume(selectedConsumer)}
              onReset={() => setConfirmAction({ type: 'reset', consumer: selectedConsumer })}
              onUnpin={(group) => unpinConsumer.mutate({ name: selectedConsumer.name, group })}
              onDelete={() => requestDeleteConsumer(selectedConsumer)}
              readOnly={readOnly}
              isResuming={resumeConsumer.isPending}
              isPausing={pauseConsumer.isPending}
              isResetting={resetConsumer.isPending}
              isUnpinning={unpinConsumer.isPending}
              pauseUnsupportedReason={pauseUnsupportedReason}
              resetUnsupportedReason={resetUnsupportedReason}
              unpinUnsupportedReason={unpinUnsupportedReason}
              issues={issues[selectedConsumer.name]}
              position={
                <ConsumerPosition
                  connectionId={connectionId}
                  streamName={streamName}
                  consumer={selectedConsumer}
                  stream={streamDetail}
                  onOpenMessage={showMessage}
                />
              }
            />
          )
        ) : isAbsent && !isLoadingError ? (
          <EmptyState
            icon={<UsersIcon className="w-full h-full" />}
            title={`Consumer "${selectedName}" not found`}
            description={
              hasChanges
                ? `It is no longer on stream ${streamName}. Your changes were not saved: you can create it again with them.`
                : `It is not on stream ${streamName}: it may have been deleted, or the server removed it after nobody used it for a while.`
            }
            action={
              <div className="flex gap-2">
                <Button variant="secondary" onClick={() => leaveDraft(() => showConsumer(null))}>
                  All consumers
                </Button>
                {hasChanges && !readOnly && <Button onClick={createAgain}>Create it again</Button>}
              </div>
            }
          />
        ) : (
          <div className="flex-1 flex items-center justify-center text-content-tertiary">
            <div className="text-center">
              <UsersIcon className="mx-auto h-12 w-12 text-content-muted mb-4" />
              <p className="text-sm mb-4">{readOnly ? 'Select a consumer to view' : 'Select a consumer to edit or create a new one'}</p>
              {!readOnly && (
                <Button
                  onClick={startCreating}
                >
                  <PlusIcon className="w-4 h-4 mr-2" />
                  Create New Consumer
                </Button>
              )}
            </div>
          </div>
        )}
      </div>

      {confirmAction && (
        <ConsumerConfirmDialog
          action={confirmAction}
          retention={streamDetail?.config.retention}
          onChange={setConfirmAction}
          onCancel={() => setConfirmAction(null)}
          onConfirm={handleConfirmAction}
          onDontAskAgain={deleteConfirmation.disable}
        />
      )}

      {review && (
        <ConfigDiffModal
          isOpen
          onClose={() => setReview(null)}
          onConfirm={() => handleUpdate(review)}
          title="Confirm Consumer Configuration Changes"
          description={`Review the changes to the consumer "${review.name}" before applying them.`}
          originalConfig={review.current}
          newConfig={review.next}
          isLoading={updateConsumer.isPending}
        />
      )}
    </div>
  )
}
