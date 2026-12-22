import { useState, useEffect, useMemo, useRef } from 'react'
import { useNavigate, useOutletContext, useSearchParams } from 'react-router-dom'
import type { ConsumerInfo, Message } from '@/types/nats'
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
import { useConnectionPolicy, useServerCapabilities } from '@/contexts/connection'
import { useConfirmation } from '@/contexts/settings'
import { useConsumerEditorEntry } from '@/stores/streamTabState/consumerEditorStore'
import { useMessagesViewEntry } from '@/stores/streamTabState/messagesViewStore'
import { toSelectedHistoryMessage } from '../messages/unified/selectedMessage'
import { BackToList } from '../common/BackToList'
import ConfigDiffModal from '../common/ConfigDiffModal'
import type { StreamViewOutletContext } from './StreamView'
import { ConsumerList } from './consumers/ConsumerList'
import { ConsumerEditor } from './consumers/ConsumerEditor'
import { ConsumerView } from './consumers/ConsumerView'
import { ConsumerConfirmDialog, type ConsumerConfirmAction } from './consumers/ConsumerConfirmDialog'
import { consumerToConfig, defaultConsumerConfig, parseResetSequence, toConsumerUpdateRequest } from './consumers/consumerUtils'
import { consumerIssues } from './consumers/consumerHealth'
import { ConsumerPosition } from './consumers/ConsumerPosition'

const NO_CONSUMERS: ConsumerInfo[] = []

export default function StreamConsumersTab() {
  const { scope, connectionId, streamName } = useOutletContext<StreamViewOutletContext>()

  // Per-stream UI state — persisted across navigations via consumerEditorStore.
  const [editorState, setEditorState] = useConsumerEditorEntry(scope)
  const { selectedName, searchQuery, isCreating, isEditing, editorMode, formDraft, formBase } = editorState

  // Ephemeral modals stay local — they should never survive a route change.
  const [showDiffModal, setShowDiffModal] = useState(false)
  const [confirmAction, setConfirmAction] = useState<ConsumerConfirmAction | null>(null)

  const {
    data: consumers = NO_CONSUMERS,
    isLoading,
    error: consumersError,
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

  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const requestedConsumer = searchParams.get('consumer')
  const answeredAt = Math.max(dataUpdatedAt, errorUpdatedAt)
  const [linkedAt, setLinkedAt] = useState<number | null>(null)
  const awaitingLink = linkedAt !== null && answeredAt <= linkedAt
  const handledLink = useRef<string | null>(null)
  useEffect(() => {
    if (!requestedConsumer) {
      handledLink.current = null
      return
    }
    if (handledLink.current === requestedConsumer) return
    handledLink.current = requestedConsumer
    setEditorState({ selectedName: requestedConsumer, isCreating: false, isEditing: false, editorMode: 'form', formDraft: null, formBase: null })
    if (!consumers.some((c) => c.name === requestedConsumer)) {
      setLinkedAt(answeredAt)
      if (!isLoading) void refetch()
    }
    setSearchParams(
      (params) => {
        params.delete('consumer')
        return params
      },
      { replace: true },
    )
  }, [requestedConsumer, consumers, answeredAt, isLoading, refetch, setEditorState, setSearchParams])

  const [, setMessagesView] = useMessagesViewEntry(scope)
  const openMessage = (message: Message) => {
    setMessagesView({ selectedMessage: toSelectedHistoryMessage(message) })
    navigate(`/streams/${encodeURIComponent(streamName)}/messages`)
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

  // Resolve live consumer from persisted name; null if deleted server-side
  // (selection reset below).
  const selectedConsumer = useMemo<ConsumerInfo | null>(() => {
    if (!selectedName) return null
    return consumers.find((c) => c.name === selectedName) ?? null
  }, [consumers, selectedName])

  // Drop a stale selection if the consumer no longer exists upstream.
  useEffect(() => {
    if (selectedName && !isLoading && !awaitingLink && consumers.length > 0 && !selectedConsumer) {
      setEditorState({ selectedName: null, isEditing: false, formDraft: null, formBase: null })
    }
  }, [selectedName, isLoading, awaitingLink, consumers.length, selectedConsumer, setEditorState])

  // Seed formDraft on entering create/edit if empty; preserve existing drafts
  // (e.g. returned mid-edit).
  useEffect(() => {
    if (isCreating && !formDraft) {
      setEditorState({ formDraft: defaultConsumerConfig })
    } else if (selectedConsumer && isEditing && (!formDraft || !formBase)) {
      const config = consumerToConfig(selectedConsumer)
      setEditorState({ formDraft: config, formBase: config })
    }
  }, [isCreating, isEditing, selectedConsumer, formDraft, formBase, setEditorState])

  const formValue = formDraft ?? defaultConsumerConfig
  const setFormValue = (next: typeof formValue) => setEditorState({ formDraft: next })

  const pendingUpdate = useMemo(() => {
    if (!formDraft || !formBase || !selectedConsumer || !isEditing) return null
    const update = toConsumerUpdateRequest(formBase, formDraft)
    const current = consumerToConfig(selectedConsumer)
    return { update, current, next: { ...current, ...update } }
  }, [formDraft, formBase, selectedConsumer, isEditing])
  const hasChanges = !!pendingUpdate && Object.keys(pendingUpdate.update).length > 0

  const handleCreate = async () => {
    try {
      const created = await createConsumer.mutateAsync(formValue)
      // The list on screen does not hold the new consumer until its next answer.
      setLinkedAt(answeredAt)
      setEditorState({ isCreating: false, formDraft: null, selectedName: created.name })
    } catch {
      /* toasted by the mutation hook; keep the editor open */
    }
  }

  const handleUpdate = async () => {
    if (!selectedConsumer || !pendingUpdate) return
    try {
      await updateConsumer.mutateAsync({ name: selectedConsumer.name, config: pendingUpdate.update })
      setShowDiffModal(false)
      setEditorState({ isEditing: false, formDraft: null, formBase: null })
    } catch {
      /* toasted by the mutation hook; keep the editor open */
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
      const pauseUntil = new Date()
      pauseUntil.setMinutes(pauseUntil.getMinutes() + (confirmAction.pauseMinutes ?? 5))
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
          sequence: parseResetSequence(confirmAction.resetSequence) ?? undefined,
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
        onRefetch={() => refetch()}
        onSelect={(consumer) => {
          setEditorState({
            selectedName: consumer.name,
            isCreating: false,
            isEditing: false,
            editorMode: 'form',
            formDraft: null,
            formBase: null,
          })
        }}
        onCreate={readOnly ? undefined : () => {
          setEditorState({ isCreating: true, selectedName: null, formDraft: null, formBase: null })
        }}
        issues={issues}
      />

      <div className={`flex-1 flex-col min-h-0 min-w-0 md:flex ${detailOpen ? 'flex' : 'hidden'}`}>
        <BackToList
          label="All consumers"
          onBack={() => setEditorState({ isCreating: false, isEditing: false, selectedName: null, formDraft: null, formBase: null })}
        />
        {isCreating && !readOnly ? (
          <ConsumerEditor
            title="Create New Consumer"
            subtitle={`Create a consumer for stream "${streamName}"`}
            mode={editorMode}
            onModeChange={(m) => setEditorState({ editorMode: m })}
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
              value={formValue}
              onChange={setFormValue}
              originalValue={formBase}
              isEditMode={true}
              hasChanges={hasChanges}
              isSaving={updateConsumer.isPending}
              onCancel={() => {
                setEditorState({ isEditing: false, editorMode: 'form', formDraft: null, formBase: null })
              }}
              onShowDiff={() => setShowDiffModal(true)}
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
                  pauseMinutes: 5,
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
                  onClick={() => {
                    setEditorState({ isCreating: true, selectedName: null, formDraft: null, formBase: null })
                  }}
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

      {showDiffModal && pendingUpdate && selectedConsumer && (
        <ConfigDiffModal
          isOpen={showDiffModal}
          onClose={() => setShowDiffModal(false)}
          onConfirm={handleUpdate}
          title="Confirm Consumer Configuration Changes"
          description={`Review the changes to the consumer "${selectedConsumer.name}" before applying them.`}
          originalConfig={pendingUpdate.current}
          newConfig={pendingUpdate.next}
          isLoading={updateConsumer.isPending}
        />
      )}
    </div>
  )
}
