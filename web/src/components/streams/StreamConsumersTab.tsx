import { useState, useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { useNavigate, useOutletContext, useSearchParams } from 'react-router-dom'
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
import { Button, PlusIcon, SkeletonRows, UsersIcon } from '@/components/ui'
import { useConnectionPaths, useConnectionPolicy, useServerCapabilities } from '@/contexts/connection'
import { useConfirmation } from '@/contexts/settings'
import { useRebasedEdit } from '@/hooks/useRebasedEdit'
import { useConsumerEditDraft } from '@/stores/drafts/editorDrafts'
import { useMessagesView } from '@/stores/drafts/messagesView'
import { stableJson } from '@/utils/stableJson'
import { toSelectedHistoryMessage } from '../messages/unified/selectedMessage'
import { BackToList } from '../common/BackToList'
import ConfigDiffModal from '../common/ConfigDiffModal'
import { EditNotice } from '../common/EditNotice'
import { useLeave } from '../common/unsavedChanges'
import type { StreamViewOutletContext } from './StreamView'
import { ConsumerList } from './consumers/ConsumerList'
import { ConsumerEditor } from './consumers/ConsumerEditor'
import { ConsumerView } from './consumers/ConsumerView'
import { ConsumerConfirmDialog, DEFAULT_PAUSE_NS, type ConsumerConfirmAction } from './consumers/ConsumerConfirmDialog'
import {
  applyConsumerUpdate,
  consumerToConfig,
  defaultConsumerConfig,
  toConsumerUpdateRequest,
} from './consumers/consumerUtils'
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
    errorUpdatedAt,
  } = useConsumers(connectionId, streamName)
  const { data: streamDetail } = useStreamDetail(streamName, connectionId)
  const issues = useMemo(
    () => Object.fromEntries(consumers.map((c) => [c.name, consumerIssues(c, streamDetail, dataUpdatedAt)])),
    [consumers, streamDetail, dataUpdatedAt],
  )

  // Resolve live consumer from persisted name; null if deleted server-side
  // (selection reset below).
  const selectedConsumer = useMemo<ConsumerInfo | null>(() => {
    if (!selectedName) return null
    return consumers.find((c) => c.name === selectedName) ?? null
  }, [consumers, selectedName])

  const formValue = formDraft ?? defaultConsumerConfig
  const setFormValue = (next: typeof formValue) => setEditorState({ formDraft: next })

  const pendingUpdate = useMemo((): Review | null => {
    if (!formDraft || !formBase || !selectedConsumer || !isEditing) return null
    const update = toConsumerUpdateRequest(formBase, formDraft)
    const current = consumerToConfig(selectedConsumer)
    return { name: selectedConsumer.name, update, current, next: applyConsumerUpdate(current, update), expectedInfo: selectedConsumer.raw_json }
  }, [formDraft, formBase, selectedConsumer, isEditing])
  const hasChanges = !!pendingUpdate && Object.keys(pendingUpdate.update).length > 0

  const leave = useLeave()
  const draftChanged = isCreating
    ? !!formDraft && stableJson(formDraft) !== stableJson(defaultConsumerConfig)
    : hasChanges
  const leaveDraft = (action: () => void) => leave(action, draftChanged)
  const showConsumer = (name: string | null) =>
    setEditorState({ selectedName: name, isCreating: false, isEditing: false, editorMode: 'form', formDraft: null, formBase: null })
  const startCreating = () =>
    setEditorState({ isCreating: true, selectedName: null, formDraft: null, formBase: null })

  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const requestedConsumer = searchParams.get('consumer')
  const answeredAt = Math.max(dataUpdatedAt, errorUpdatedAt)
  const [linkedAt, setLinkedAt] = useState<number | null>(null)
  // The draft renders ahead of the state of this component, so what reacts to the draft looks here.
  const awaitedAt = useRef<number | null>(null)
  const awaitFreshList = () => {
    awaitedAt.current = answeredAt
    setLinkedAt(answeredAt)
  }
  const awaitingLink = linkedAt !== null && answeredAt <= linkedAt
  const handledLink = useRef<string | null>(null)
  const openLink = (name: string) => {
    if (name === selectedName && isEditing) return
    leaveDraft(() => {
      const listed = consumers.some((c) => c.name === name)
      if (!listed) awaitFreshList()
      showConsumer(name)
      if (listed) return
      if (!isLoading) void refetch()
    })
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
    if (handledLink.current === requestedConsumer) return
    handledLink.current = requestedConsumer
    latestOpenLink.current(requestedConsumer)
    setSearchParams(
      (params) => {
        params.delete('consumer')
        return params
      },
      { replace: true },
    )
  }, [requestedConsumer, setSearchParams])

  const [, setMessagesView] = useMessagesView(scope)
  const openMessage = (message: Message) => {
    setMessagesView({ selectedMessage: toSelectedHistoryMessage(message) })
    navigate(paths.stream(streamName))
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
  const prioritizedUnsupportedReason = unsupportedReason('priorityPrioritized')

  const deleteConfirmation = useConfirmation('deleteConsumer')

  // Delete consumer + clear selection; shared by confirm-dialog and
  const performDeleteConsumer = async (consumer: ConsumerInfo): Promise<boolean> => {
    try {
      await deleteConsumer.mutateAsync(consumer.name)
      if (selectedName === consumer.name) {
        setEditorState({ selectedName: null, isEditing: false, formDraft: null, formBase: null })
      }
      return true
    } catch {
      // onError already toasted; swallow to avoid unhandled rejection.
      return false
    }
  }

  const requestDeleteConsumer = (consumer: ConsumerInfo) => {
    if (!deleteConfirmation.enabled) {
      void performDeleteConsumer(consumer)
      return
    }
    setConfirmAction({ type: 'delete', consumer })
  }

  // Drop a stale selection if the consumer no longer exists upstream.
  useEffect(() => {
    const awaiting = awaitedAt.current !== null && answeredAt <= awaitedAt.current
    if (selectedName && !isLoading && !awaiting && consumers.length > 0 && !selectedConsumer) {
      setEditorState({ selectedName: null, isEditing: false, formDraft: null, formBase: null })
    }
  }, [selectedName, isLoading, answeredAt, consumers.length, selectedConsumer, setEditorState])

  useEffect(() => {
    if (isCreating && !formDraft) setEditorState({ formDraft: defaultConsumerConfig })
  }, [isCreating, formDraft, setEditorState])

  const currentConfig = useMemo(() => (selectedConsumer ? consumerToConfig(selectedConsumer) : null), [selectedConsumer])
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
      const created = await createConsumer.mutateAsync(formValue)
      // The list on screen does not hold the new consumer until its next answer.
      awaitFreshList()
      setEditorState({ isCreating: false, formDraft: null, selectedName: created.name })
    } catch {
      /* toasted by the mutation hook; keep the editor open */
    }
  }

  const handleUpdate = async ({ name, update, expectedInfo }: Review) => {
    try {
      await updateConsumer.mutateAsync({ name, config: update, expectedInfo })
      setReview(null)
      setEditorState({ isEditing: false, formDraft: null, formBase: null })
    } catch (error) {
      // Toasted by the mutation hook. The form shows the new values next to the edit.
      if (changedSettings(error)) setReview(null)
    }
  }

  const handleConfirmAction = async () => {
    if (!confirmAction) return
    if (confirmAction.type === 'delete') {
      // Persist the opt-out only after a successful delete, so a failed op
      // never silently disables prompts.
      const didDisable = confirmAction.dontAskAgain ?? false
      const succeeded = await performDeleteConsumer(confirmAction.consumer)
      if (didDisable && succeeded) {
        deleteConfirmation.disable()
      }
    } else if (confirmAction.type === 'pause') {
      const pauseUntil = new Date(Date.now() + (confirmAction.pauseNs ?? DEFAULT_PAUSE_NS) / 1_000_000)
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
            isEditMode={false}
            isSaving={createConsumer.isPending}
            onCancel={() => setEditorState({ isCreating: false, formDraft: null, formBase: null })}
            onCreate={handleCreate}
            priorityUnsupportedReason={unpinUnsupportedReason}
            prioritizedUnsupportedReason={prioritizedUnsupportedReason}
          />
        ) : isLoading || (awaitingLink && !selectedConsumer) ? (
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
              originalValue={formBase}
              isEditMode={true}
              hasChanges={hasChanges}
              isSaving={updateConsumer.isPending}
              onTextBroken={setIsTextBroken}
              notice={<EditNotice edit={edit} noun="consumer" hasChanges={hasChanges} />}
              onCancel={() => {
                setEditorState({ isEditing: false, editorMode: 'form', formDraft: null, formBase: null })
              }}
              onShowDiff={() => setReview(pendingUpdate)}
              priorityUnsupportedReason={unpinUnsupportedReason}
              prioritizedUnsupportedReason={prioritizedUnsupportedReason}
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
                  firstSeq={streamDetail?.state?.first_seq}
                  streamSubjects={streamDetail?.subjects}
                  onOpenMessage={openMessage}
                />
              }
            />
          )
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
          onChange={setConfirmAction}
          onCancel={() => setConfirmAction(null)}
          onConfirm={handleConfirmAction}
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
