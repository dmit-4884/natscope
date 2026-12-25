import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useConnectionPolicy } from '@/contexts/connection'
import { useStreamBookmarks } from '@/contexts/bookmarks'
import { useDecodedAs } from '@/contexts/proto'
import { useStreamDetail } from '@/contexts/streams'
import { useCreateMapping } from '@/contexts/mappings'
import { useDeleteMessage } from '@/contexts/messages'
import { matchSubject, subjectPattern } from '@/shared/domain/subjectMatch'
import { useBehaviorPolicy, useConfirmation, useDisplayPreferences } from '@/contexts/settings'
import { toast } from '@/utils/toast'
import { copyText } from '@/utils/clipboard'
import { formatBytes, formatDateTime } from '@/utils/formatters'
import ErrorAlert from '@/components/ui/ErrorAlert'
import { Alert, Badge, Button, CloseIcon, RefreshIcon, ReplyIcon, TrashIcon, PlusIcon, ChevronDownIcon, ChevronUpIcon, DocumentIcon, EmptyState } from '@/components/ui'
import Tooltip from '@/components/common/Tooltip'
import { getErrorMessage } from '@/api/errors'
import type { TypeCandidate } from '@/api/decode'
import { readableHeaders } from '@/utils/messageHeaders'
import { isJetStreamControlReply } from '@/shared/domain/replySubject'
import { decodeBase64ToUtf8 } from '@/utils/base64'
import { parseJson } from '@/utils/json'
import { inexactSequenceText, sequenceLabel } from '@/shared/domain/sequence'
import type { DeletedMessage, SelectedMessage } from '@/types/messages'
import { BookmarkButton } from '../bookmarks/BookmarkButton'
import { BookmarkNote } from '../bookmarks/BookmarkNote'
import { useBookmarkToggle } from '../bookmarks/useBookmarkToggle'
import PayloadViewer from './PayloadViewer'
import { DecodeNotices } from './DecodeNotices'
import { DetectTypeDialog } from './DetectTypeDialog'
import { MessageConsumers } from './MessageConsumers'
import { MessageDeleteDialog } from './MessageDeleteDialog'
import { buildResendDraft, type ResendDraft } from './resend'
import type { MessageNavigation } from './unified/useMessageNavigation'
import { useViewedMessage } from './useViewedMessage'

const NO_NUMBER = 'This message has no number to step from: a consumer finished it before natscope could read it from the stream'

type DetectedType = Pick<TypeCandidate, 'messageType' | 'sourceId' | 'framing'>

interface UnifiedMessageViewerProps {
  streamName: string | null
  connectionId: string | null
  selectedMessage: SelectedMessage | null
  onOpenMappings?: (subjectPattern: string) => void
  /** Called when the message is not in the stream any more because the user deleted it, or wanted to. */
  onDeleted?: (message: DeletedMessage) => void
  /** Called to open whatever message the stream has under the number now. */
  onOpenNumber?: (sequence: number) => void
  /** Called to load a message into the publish form and switch to the Publish tab. */
  onResend?: (draft: ResendDraft) => void
  onReply?: (message: SelectedMessage) => void
  /** Why nobody waits for a reply to the message, although it names a reply subject; null when somebody may. */
  noReplyReason?: string | null
  onClose?: () => void
  /** Prev/next stepping controls; buttons render only when provided. */
  navigation?: MessageNavigation
}

function parsedPayload(message: SelectedMessage): unknown {
  if (message.content_type !== 'json') return undefined
  try {
    return parseJson(decodeBase64ToUtf8(message.data_base64))
  } catch {
    return undefined
  }
}

/** A type the user picked for one message. */
interface PickedType {
  messageId: string
  type: DetectedType
  isMapped: boolean
}

function UnifiedMessageViewer({
  streamName,
  connectionId,
  selectedMessage,
  onOpenMappings,
  onDeleted,
  onOpenNumber,
  onResend,
  onReply,
  noReplyReason = null,
  onClose,
  navigation,
}: UnifiedMessageViewerProps) {
  const display = useDisplayPreferences()
  const deleteConfirmation = useConfirmation('deleteMessage')
  const { readOnly } = useConnectionPolicy()
  const behavior = useBehaviorPolicy()
  const { data: streamDetail } = useStreamDetail(streamName, connectionId)
  const viewed = useViewedMessage(connectionId, streamName, selectedMessage)
  const { message, identity, stored, isTruncated } = viewed
  const { mutateAsync: deleteMessage, isPending: deleting } = useDeleteMessage(connectionId, streamName)
  const { mutate: createMapping, isPending: savingMapping } = useCreateMapping()
  const bookmarks = useStreamBookmarks(connectionId, streamName)
  const { toggle: toggleBookmark, confirm: bookmarkConfirm } = useBookmarkToggle(connectionId ?? '', streamName ?? '')

  const [deleteOpen, setDeleteOpen] = useState(false)
  const [detectOpen, setDetectOpen] = useState(false)
  const [resending, setResending] = useState(false)
  const [pickedType, setPickedType] = useState<PickedType | null>(null)

  const [viewedId, setViewedId] = useState(selectedMessage?.id)
  if (viewedId !== selectedMessage?.id) {
    setViewedId(selectedMessage?.id)
    setDeleteOpen(false)
    setDetectOpen(false)
  }

  // The type of the user's choice stands until the server decodes the message by a mapping.
  const picked = pickedType && pickedType.messageId === message?.id && !(message.decodedType && !message.decodedAuto) ? pickedType : null
  const decodedAs = useDecodedAs(message?.data_base64 ?? '', picked?.type ?? null)
  const decoding = picked !== null && decodedAs.isFetching && !decodedAs.data
  const decoded = picked
    ? {
        type: picked.type.messageType,
        value: decodedAs.data?.decoded,
        notes: decodedAs.data?.decode_notes ?? null,
        error: decodedAs.error ? `Decode failed: ${getErrorMessage(decodedAs.error)}` : (decodedAs.data?.decode_error ?? null),
      }
    : { type: message?.decodedType, value: message?.decoded, notes: message?.decodeNotes ?? null, error: message?.decodeError ?? null }
  const isDecoded = decoded.value !== undefined

  const jsonData = useMemo(() => (message && !isDecoded ? parsedPayload(message) : undefined), [message, isDecoded])
  const headers = useMemo(() => readableHeaders(message?.headers), [message?.headers])

  const { readWhole } = viewed
  const readWholePayload = async () => (await readWhole())?.data_base64 ?? null

  /** The pattern of the stream that takes the subject, or a guess. */
  const patternOf = useCallback(
    (subject: string) => streamDetail?.subjects?.find((pattern) => matchSubject(subject, pattern)) ?? subjectPattern(subject),
    [streamDetail?.subjects],
  )

  const performDelete = async (secure: boolean) => {
    if (!connectionId || !streamName || !identity) return
    try {
      const outcome = await deleteMessage({ message: identity, secure })
      if (outcome === 'deleted') toast.success(`Message #${identity.sequence} deleted`)
      else toast.info(`Message #${identity.sequence} was already gone from the stream`)
      setDeleteOpen(false)
      onDeleted?.({ connectionId, streamName, sequence: identity.sequence })
    } catch {
      /* the mutation says why, and the message is read again */
    }
  }

  // Open confirm dialog, or delete straight away when confirmation is disabled.
  const requestDelete = () => {
    if (deleteConfirmation.enabled) setDeleteOpen(true)
    else void performDelete(behavior.secureDeleteDefault)
  }

  const current = useRef(selectedMessage?.id)
  useEffect(() => {
    current.current = selectedMessage?.id
  }, [selectedMessage?.id])

  const handleResend = async () => {
    if (!message || !onResend) return
    const asked = selectedMessage?.id
    setResending(true)
    try {
      // A preview would lose the rest of the payload.
      const whole = await readWhole()
      // Whoever has picked another message meanwhile stays with that one.
      if (!whole || current.current !== asked) return
      onResend(
        buildResendDraft(
          {
            subject: whole.subject,
            dataBase64: whole.data_base64,
            decoded: picked ? decoded.value : whole.decoded,
            decodedAuto: picked ? !picked.isMapped : whole.decodedAuto,
            decodeNotes: picked ? (decoded.notes ?? undefined) : whole.decodeNotes,
            headers: whole.headers,
          },
          patternOf,
        ),
      )
      if (streamName) toast.success('Loaded into publish form')
    } catch (error) {
      toast.error(`Failed to load the full payload: ${getErrorMessage(error)}`)
    } finally {
      setResending(false)
    }
  }

  const saveMapping = ({ messageType, sourceId, framing }: DetectedType, pattern: string) => {
    const type = { messageType, sourceId, framing }
    createMapping(
      { pattern, ...type },
      {
        onSuccess: () => {
          setDetectOpen(false)
          setPickedType({ messageId: selectedMessage!.id, type, isMapped: true })
          toast.success(`Mapped ${pattern} to ${messageType}`)
        },
      },
    )
  }

  if (!selectedMessage || !message) {
    return (
      <div className="h-full flex items-center justify-center text-content-tertiary">
        <div className="text-center">
          <DocumentIcon className="mx-auto h-12 w-12 text-content-muted mb-4" />
          <p className="text-sm">Select a message to view details</p>
        </div>
      </div>
    )
  }

  const canLoadFull = identity !== null && stored.is !== 'gone' && stored.is !== 'other'
  const truncatedForGood = isTruncated && !canLoadFull
  const guess: DetectedType | null =
    picked && !picked.isMapped
      ? picked.type
      : !picked && message.decodedAuto && message.decodedType && message.decodedSourceId
        ? { messageType: message.decodedType, sourceId: message.decodedSourceId, framing: message.decodeNotes?.framing }
        : null
  const canDetect = message.content_type === 'binary' && !picked?.isMapped && (!decoded.type || !!guess)
  /** The message can be acted on by its number. */
  const isHere = streamName !== null && identity !== null && canLoadFull
  const bookmark = isHere ? bookmarks.of(identity) : undefined
  const loadFullError = isTruncated && stored.is === 'unknown' ? getErrorMessage(stored.error) : null

  // Divider between the nav pair and the action icons, only when both sides render.
  const showActionSeparator = !!navigation && (isHere || (!readOnly && !!onResend && !!message.subject))

  if (stored.is === 'other') {
    return (
      <div className="h-full flex items-center justify-center p-6" data-testid="message-replaced">
        <EmptyState
          title={`#${identity!.sequence} is another message now`}
          description="The stream was made anew, or the connection leads to another server. The message you had open is not there."
          action={onOpenNumber && <Button onClick={() => onOpenNumber(identity!.sequence)}>Open the new #{identity!.sequence}</Button>}
        />
      </div>
    )
  }

  return (
    <div className="flex flex-col h-full">
      {/* Header */}
      <div className="p-4 bg-surface-primary border-b">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 mb-2">
          <div className="flex items-center gap-2 min-w-0">
            <h2 className="text-lg font-semibold text-content-primary whitespace-nowrap">
              {message.sequence ? `Message #${sequenceLabel(message)}` : 'Live Message'}
            </h2>
            {message.isLive && (
              <span className="px-2 py-0.5 text-xs font-medium bg-status-success-light text-green-700 rounded-full">
                Live
              </span>
            )}
          </div>
          <div className="flex items-center gap-0.5 flex-none">
            {navigation && (
              <span
                className="inline-flex rounded-lg border border-border overflow-hidden"
                role="group"
                aria-label="Message navigation"
              >
                <Tooltip content={navigation.canNavigate
                  ? 'Previous message (↑)'
                  : NO_NUMBER}>
                  <button
                    type="button"
                    onClick={navigation.goPrev}
                    disabled={navigation.prevDisabled}
                    data-repeatable
                    aria-label="Previous message"
                    data-testid="msg-nav-prev"
                    className="px-2 py-1 text-content-muted hover:text-gray-700 hover:bg-surface-tertiary transition-colors disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-transparent disabled:hover:text-content-muted"
                  >
                    {navigation.prevLoading ? (
                      <RefreshIcon className="w-4 h-4 animate-spin" />
                    ) : (
                      <ChevronUpIcon className="w-4 h-4" />
                    )}
                  </button>
                </Tooltip>
                <Tooltip content={navigation.canNavigate
                  ? 'Next message (↓)'
                  : NO_NUMBER}>
                  <button
                    type="button"
                    onClick={navigation.goNext}
                    disabled={navigation.nextDisabled}
                    data-repeatable
                    aria-label="Next message"
                    data-testid="msg-nav-next"
                    className="px-2 py-1 border-l border-border text-content-muted hover:text-gray-700 hover:bg-surface-tertiary transition-colors disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-transparent disabled:hover:text-content-muted"
                  >
                    {navigation.nextLoading ? (
                      <RefreshIcon className="w-4 h-4 animate-spin" />
                    ) : (
                      <ChevronDownIcon className="w-4 h-4" />
                    )}
                  </button>
                </Tooltip>
              </span>
            )}
            {showActionSeparator && <span className="w-px h-[18px] bg-surface-hover mx-2" aria-hidden="true" />}
            {isHere && (
              <BookmarkButton className="p-1.5" isBookmarked={!!bookmark} onToggle={() => toggleBookmark(identity, bookmark)} />
            )}
            {!readOnly && onResend && message.subject && (
              <Tooltip
                content={
                  truncatedForGood
                    ? 'Only the start of this message is here and the rest cannot be read, so it cannot be resent intact'
                    : 'Edit & resend: load this message into the publish form'
                }
              >
                <button
                  type="button"
                  onClick={() => void handleResend()}
                  disabled={truncatedForGood || resending}
                  aria-label="Resend message"
                  data-testid="resend-message"
                  className="p-1.5 rounded-md text-content-muted hover:text-accent hover:bg-accent-light transition-colors disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-content-muted"
                >
                  <RefreshIcon className="w-4 h-4" />
                </button>
              </Tooltip>
            )}
            {!readOnly && onReply && message.reply && (
              <Tooltip
                content={
                  isJetStreamControlReply(message.reply)
                    ? 'This message came from a JetStream consumer: a reply would acknowledge it, so Reply is off'
                    : (noReplyReason ?? `Reply to the waiting request on ${message.reply}`)
                }
              >
                <button
                  type="button"
                  onClick={() => onReply(message)}
                  disabled={isJetStreamControlReply(message.reply) || noReplyReason !== null}
                  aria-label="Reply to message"
                  data-testid="reply-message"
                  className="p-1.5 rounded-md text-content-muted hover:text-accent hover:bg-accent-light transition-colors disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-content-muted"
                >
                  <ReplyIcon className="w-4 h-4" />
                </button>
              </Tooltip>
            )}
            {!readOnly && isHere && (
              <Tooltip content="Delete this message from the stream">
                <button
                  type="button"
                  onClick={requestDelete}
                  disabled={deleting}
                  aria-label="Delete message"
                  data-testid="delete-message"
                  className="p-1.5 rounded-md text-content-muted hover:text-status-error-text hover:bg-status-error-bg transition-colors disabled:opacity-50"
                >
                  <TrashIcon className="w-4 h-4" />
                </button>
              </Tooltip>
            )}
            {onClose && (
              <Tooltip content="Close the details">
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close details"
                  className="p-1.5 rounded-md text-content-muted hover:text-content-secondary hover:bg-surface-hover transition-colors"
                >
                  <CloseIcon className="w-4 h-4" />
                </button>
              </Tooltip>
            )}
          </div>
        </div>
        <div className="text-sm text-content-secondary flex flex-wrap items-center gap-y-1">
          <button
            type="button"
            className="min-w-0 break-all rounded px-1 -mx-1 text-left font-mono transition-colors hover:bg-surface-hover"
            onClick={() => void copyText(message.subject, 'Copied the subject')}
            title="Click to copy subject"
          >
            {message.subject || '—'}
          </button>
          <span className="mx-2">•</span>
          <span className="whitespace-nowrap">{formatBytes(message.data_size)}</span>
          <span className="mx-2">•</span>
          <span className="whitespace-nowrap">
            {message.timestamp ? formatDateTime(message.timestamp) : '—'}
          </span>
          {isTruncated && (
            <>
              <span className="mx-2">•</span>
              <span
                className="px-2 py-0.5 text-xs font-medium bg-status-warning-light text-amber-800 rounded-full"
                title={
                  canLoadFull
                    ? `Server truncated this preview to keep the list response small. Original size: ${formatBytes(message.data_size)}.`
                    : `Only the start of the message is here, and there is no stored copy to read the rest from. Original size: ${formatBytes(message.data_size)}.`
                }
              >
                Preview
              </span>
              {canLoadFull && (
                <button
                  type="button"
                  disabled={viewed.isLoadingWhole}
                  onClick={viewed.showWhole}
                  className="ml-2 text-xs font-medium text-accent hover:text-accent-text disabled:opacity-50"
                >
                  {viewed.isLoadingWhole ? 'Loading…' : 'Load full payload'}
                </button>
              )}
              {loadFullError && (
                <span className="ml-2 text-xs text-status-error-text" title={loadFullError}>
                  failed
                </span>
              )}
            </>
          )}
        </div>
        {bookmark && connectionId && (
          <div className="mt-2 flex items-center gap-1" data-testid="message-note">
            <BookmarkNote key={bookmark.id} connectionId={connectionId} bookmark={bookmark} />
          </div>
        )}
      </div>

      {stored.is === 'gone' && (
        <Alert variant="warning" title="This message is no longer in the stream" className="m-2" data-testid="message-gone">
          What you see is the copy natscope read before. Since then the message was deleted, purged or expired, a consumer finished it, or the
          connection leads to another server.
        </Alert>
      )}
      {stored.is === 'unknown' && (
        <Alert variant="warning" title="Nobody could say whether this message is still in the stream" className="m-2">
          {getErrorMessage(stored.error)}
        </Alert>
      )}

      {message.exact_sequence && (
        <p className="px-4 py-2 border-b bg-status-warning-bg text-xs text-status-warning-text" data-testid="inexact-sequence">
          {inexactSequenceText(message.exact_sequence)}
        </p>
      )}

      {streamName && connectionId && identity && (
        <MessageConsumers connectionId={connectionId} streamName={streamName} message={{ ...identity, subject: message.subject }} stored={stored} />
      )}

      {/* JSON and text say themselves what they are, so only bytes ask for a type, once the server has said that it knows none. */}
      {decoded.type || (message.content_type === 'binary' && stored.is !== 'checking') ? (
        <div className="px-4 py-3 bg-surface-secondary border-b">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-xs font-medium text-content-tertiary">Proto Type:</span>
              {decoded.type ? (
                <>
                  <span className="text-sm font-mono text-accent bg-accent-light px-2 py-1 rounded truncate">
                    {decoded.type}
                  </span>
                  {!picked && decoded.notes?.mappingPattern && (
                    <span className="text-xs text-content-tertiary truncate" title={decoded.notes.mappingPattern} data-testid="decoded-via">
                      via {decoded.notes.mappingPattern}
                    </span>
                  )}
                  {guess && !picked && (
                    <Tooltip content="No mapping matches this subject. This type decodes every byte and scores higher than any other.">
                      <Badge variant="primary" shape="pill" data-testid="decoded-auto">
                        Auto-detected
                      </Badge>
                    </Tooltip>
                  )}
                </>
              ) : (
                <>
                  <span className="text-sm text-content-muted">Not configured</span>
                  {onOpenMappings && message.subject && (
                    <button
                      onClick={() => onOpenMappings(patternOf(message.subject))}
                      className="ml-3 px-3 py-1.5 text-xs font-medium text-content-inverse bg-accent hover:bg-accent-hover rounded-md transition-colors flex items-center gap-1.5"
                    >
                      <PlusIcon className="w-3.5 h-3.5" />
                      Add Mapping
                    </button>
                  )}
                </>
              )}
            </div>
            <div className="flex items-center gap-2 flex-none">
              {guess && (
                <Button
                  size="sm"
                  variant="secondary"
                  loading={savingMapping && !detectOpen}
                  onClick={() => saveMapping(guess, subjectPattern(message.subject))}
                  data-testid="save-detected-mapping"
                >
                  Save as mapping
                </Button>
              )}
              {canDetect && (
                <Tooltip content={isTruncated ? 'Load the full payload first' : 'Rank every message type by how well this payload decodes as it'}>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={isTruncated}
                    onClick={() => setDetectOpen(true)}
                    data-testid="detect-type"
                  >
                    Detect type
                  </Button>
                </Tooltip>
              )}
            </div>
          </div>

          {decoded.error && !isDecoded && !decoding && <ErrorAlert message={decoded.error} className="mt-2" />}
          {isDecoded && <DecodeNotices notes={decoded.notes} messageType={decoded.type ?? ''} totalBytes={message.data_size} error={decoded.error} />}
        </div>
      ) : null}

      <div className="flex-1 overflow-hidden">
        <PayloadViewer
          rawData={message.data_base64}
          payloadId={selectedMessage.id}
          decodedData={decoded.value}
          jsonData={jsonData}
          isJson={message.content_type === 'json'}
          headers={headers}
          isDecoding={decoding}
          jsonIndentSize={display.jsonIndentSize}
          truncated={isTruncated}
          truncatedFullSize={message.data_size}
          onLoadFull={canLoadFull ? viewed.showWhole : undefined}
          loadingFull={viewed.isLoadingWhole}
          loadFullError={loadFullError}
          readWhole={canLoadFull ? readWholePayload : undefined}
        />
      </div>

      {detectOpen && (
        <DetectTypeDialog
          dataBase64={message.data_base64}
          subject={message.subject}
          saving={savingMapping}
          onClose={() => setDetectOpen(false)}
          onUse={(type) => {
            setDetectOpen(false)
            setPickedType({ messageId: selectedMessage.id, type, isMapped: false })
          }}
          onSave={saveMapping}
        />
      )}

      {identity && (
        <MessageDeleteDialog
          isOpen={deleteOpen}
          sequence={identity.sequence}
          isSchedule={'Nats-Schedule' in headers}
          defaultSecure={behavior.secureDeleteDefault}
          onCancel={() => setDeleteOpen(false)}
          onConfirm={({ secure, dontAskAgain }) => {
            if (dontAskAgain) deleteConfirmation.disable()
            return performDelete(secure)
          }}
        />
      )}
      {bookmarkConfirm}
    </div>
  )
}

export default memo(UnifiedMessageViewer)
