import { memo, useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useConnectionPolicy } from '@/contexts/connection'
import { toast } from '@/utils/toast'
import { copyText } from '@/utils/clipboard'
import { formatBytes, formatDateTime } from '@/utils/formatters'
import { streamKeys, useStreamDetail } from '@/contexts/streams'
import { useCreateMapping, useMappingItems } from '@/contexts/mappings'
import ErrorAlert from '@/components/ui/ErrorAlert'
import { Badge, Button, CloseIcon, RefreshIcon, ReplyIcon, TrashIcon, PlusIcon, ChevronDownIcon, ChevronUpIcon, DocumentIcon } from '@/components/ui'
import Tooltip from '@/components/common/Tooltip'
import { decodeMessage, type TypeCandidate } from '@/api/decode'
import type { Framing } from '@/api/framing'
import { getMessage } from '@/api/messages'
import { deleteMessage } from '@/api/management'
import {
  dropCachedMessage,
  getSubjectPattern as getPatternFromSubject,
  matchesPattern as subjectMatchesPattern,
} from '@/contexts/messages'
import { resolveMapping } from '@/shared/domain/resolveMapping'
import { isJetStreamControlReply } from '@/shared/domain/replySubject'
import { decodeBase64ToUtf8 } from '@/utils/base64'
import { parseJson, stringifyJson } from '@/utils/json'
import { inexactSequenceText, isAddressable, sequenceLabel } from '@/shared/domain/sequence'
import type { DeletedMessage, SelectedMessage } from '@/types/messages'
import { getErrorMessage } from '@/api/errors'
import { useDisplayPreferences, useConfirmation, useBehaviorPolicy } from '@/contexts/settings'
import PayloadViewer from './PayloadViewer'
import { DecodeNotices, type DecodeNotes } from './DecodeNotices'
import { DetectTypeDialog } from './DetectTypeDialog'
import { BookmarkButton } from './Bookmarks'
import { MessageConsumers } from './MessageConsumers'
import { MessageDeleteDialog } from './MessageDeleteDialog'
import { buildResendDraft, type ResendDraft } from './resend'
import type { MessageNavigation } from './unified/useMessageNavigation'

interface UnifiedMessageViewerProps {
  streamName: string | null
  connectionId: string | null
  selectedMessage: SelectedMessage | null
  onOpenMappings?: (subjectPattern: string) => void
  /**
   * Called after a message is deleted so the parent can clear the selection.
   */
  onDeleted?: (message: DeletedMessage) => void
  /**
   * Called to load a message into the publish form and switch to the Publish
   * tab.
   */
  onResend?: (draft: ResendDraft) => void
  onReply?: (message: SelectedMessage) => void
  onClose?: () => void
  /** Prev/next stepping controls; buttons render only when provided. */
  navigation?: MessageNavigation
}

// Parse base64 as JSON (content_type 'json' only).
const parseJsonData = (base64Data: string): unknown | null => {
  try {
    return parseJson(decodeBase64ToUtf8(base64Data))
  } catch {
    return null
  }
}

function UnifiedMessageViewer({
  streamName,
  connectionId,
  selectedMessage,
  onOpenMappings,
  onDeleted,
  onResend,
  onReply,
  onClose,
  navigation,
}: UnifiedMessageViewerProps) {
  const display = useDisplayPreferences()
  const queryClient = useQueryClient()
  const deleteConfirmation = useConfirmation('deleteMessage')
  const { readOnly } = useConnectionPolicy()
  const behavior = useBehaviorPolicy()
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [selectedProtoType, setSelectedProtoType] = useState('')
  const [selectedSourceId, setSelectedSourceId] = useState('')
  const [selectedFraming, setSelectedFraming] = useState<Framing | undefined>()
  const [selectedFingerprint, setSelectedFingerprint] = useState<string | undefined>()
  const [decodedData, setDecodedData] = useState<unknown>(null)
  const [decoding, setDecoding] = useState(false)
  const [decodeError, setDecodeError] = useState<string | null>(null)
  const [hasDecodedForType, setHasDecodedForType] = useState<string | null>(null)
  const [decodeNotes, setDecodeNotes] = useState<DecodeNotes | null>(null)
  const [detectOpen, setDetectOpen] = useState(false)
  const [picked, setPicked] = useState<TypeCandidate | null>(null)
  const [savedMapping, setSavedMapping] = useState(false)

  const { data: mappings = [] } = useMappingItems()
  const { mutate: createMapping, isPending: savingMapping } = useCreateMapping()

  // "Load full payload" override; reset on selection change so the button
  // reappears.
  const [fullMessage, setFullMessage] = useState<SelectedMessage | null>(null)
  const [loadingFull, setLoadingFull] = useState(false)
  const [loadFullError, setLoadFullError] = useState<string | null>(null)

  const selectionIdRef = useRef<string | undefined>(undefined)
  useEffect(() => {
    selectionIdRef.current = selectedMessage?.id
  }, [selectedMessage?.id])

  const [viewedId, setViewedId] = useState<string | undefined>(undefined)
  if (viewedId !== selectedMessage?.id) {
    setViewedId(selectedMessage?.id)
    setDeleteOpen(false)
    const server = selectedMessage?.decoded && selectedMessage.decodedType ? selectedMessage : null
    const mapped = selectedMessage && !selectedMessage.isLive && !selectedMessage.decodedType
      ? resolveMapping(selectedMessage.subject, mappings)
      : null
    setDecodedData(server ? server.decoded : null)
    setSelectedProtoType(server?.decodedType ?? mapped?.messageType ?? '')
    setHasDecodedForType(server?.decodedType ?? null)
    setDecodeNotes(server ? { unknownCount: server.decodedUnknownFields ?? 0, validBytes: server.decodedValidBytes } : null)
    setSelectedSourceId(mapped?.sourceId ?? '')
    setSelectedFraming(mapped?.framing)
    setSelectedFingerprint(mapped?.pinnedFingerprint)
    setDecodeError(null)
    setDecoding(false)
    setFullMessage(null)
    setLoadFullError(null)
    setLoadingFull(false)
    setDetectOpen(false)
    setPicked(null)
    setSavedMapping(false)
  }

  // selectedMessage already carries all data; list endpoint returns identical
  // data, no re-fetch.
  const message = (fullMessage ?? selectedMessage) as SelectedMessage | null
  const isTruncated = (selectedMessage?.truncated && !fullMessage) === true
  /** The sequence to act on; unset for a message without one, or with one a browser cannot hold exactly. */
  const sequence = selectedMessage?.sequence && isAddressable(selectedMessage.sequence) ? selectedMessage.sequence : undefined
  const canLoadFull = !!streamName && !!sequence
  const truncatedForGood = isTruncated && !canLoadFull

  const jsonData = useMemo(
    () =>
      !decodedData && message?.data_base64 && message?.content_type === 'json'
        ? parseJsonData(message.data_base64)
        : null,
    [message?.data_base64, message?.content_type, decodedData],
  )

  const handleLoadFull = useCallback(async () => {
    if (!connectionId || !streamName || !sequence) return
    const idAtCall = selectedMessage?.id
    setLoadingFull(true)
    setLoadFullError(null)
    try {
      const full = await getMessage(connectionId, streamName, sequence)
      if (selectionIdRef.current !== idAtCall) return
      // Normalize snake_case API fields to camelCase; else merged message
      // exposes undefined decodedType and decode silently nulls.
      setFullMessage({
        ...full,
        decodedType: full.decoded_type,
        decodeError: full.decode_error,
        decodedUnknownFields: full.decoded_unknown_fields,
        decodedValidBytes: full.decoded_valid_bytes,
        decodedAuto: full.decoded_auto,
        decodedSourceId: full.decoded_source_id,
      } as SelectedMessage)
      toast.success('Full payload loaded')
    } catch (err: unknown) {
      if (selectionIdRef.current !== idAtCall) return
      const msg = getErrorMessage(err)
      setLoadFullError(msg)
      toast.error(`Failed to load: ${msg}`)
    } finally {
      if (selectionIdRef.current === idAtCall) setLoadingFull(false)
    }
  }, [connectionId, streamName, sequence, selectedMessage?.id])

  const { data: streamDetail } = useStreamDetail(streamName, connectionId)

  const performDelete = useCallback(
    async (secure: boolean) => {
      if (!connectionId || !streamName || !sequence || !selectedMessage) return
      setDeleting(true)
      try {
        // The sequence can stand for another message now: the stream was made anew, or the connection got another account.
        const stored = await getMessage(connectionId, streamName, sequence)
        if (stored.subject !== selectedMessage.subject || stored.timestamp !== selectedMessage.timestamp) {
          toast.error(`Nothing was deleted: #${sequence} is another message now, so the list was read again`)
          void queryClient.invalidateQueries({ queryKey: streamKeys.messages(connectionId, streamName) })
          return
        }
        await deleteMessage(connectionId, streamName, sequence, secure)
        dropCachedMessage(queryClient, connectionId, streamName, sequence)
        // The count and the first sequence in the header come from the stream detail.
        queryClient.invalidateQueries({ queryKey: streamKeys.detail(connectionId, streamName) })
        toast.success(`Message #${sequence} deleted`)
        setDeleteOpen(false)
        onDeleted?.({ connectionId, streamName, sequence })
      } catch (err) {
        toast.error(`Failed to delete: ${getErrorMessage(err)}`)
      } finally {
        setDeleting(false)
      }
    },
    [connectionId, streamName, sequence, selectedMessage, queryClient, onDeleted],
  )

  // Open confirm dialog, or delete straight away when confirmation is disabled.
  const requestDelete = useCallback(() => {
    if (!deleteConfirmation.enabled) {
      void performDelete(behavior.secureDeleteDefault)
      return
    }
    setDeleteOpen(true)
  }, [deleteConfirmation.enabled, behavior.secureDeleteDefault, performDelete])

  // Prefer decoded view so the user edits JSON not base64. CRITICAL: list
  // payloads are truncated — must fetch FULL before resend or bytes corrupt.
  const handleResend = useCallback(async () => {
    if (!message?.subject || !onResend) return

    // Resolve to full, untruncated message before building the draft.
    let resendMessage = message
    let resendDecoded =
      decodedData ?? jsonData ?? (typeof message.decoded === 'object' ? message.decoded : undefined)
    if (isTruncated && connectionId && streamName && selectedMessage?.sequence) {
      const requestedId = selectionIdRef.current
      try {
        const full = await getMessage(connectionId, streamName, selectedMessage.sequence)
        if (selectionIdRef.current !== requestedId) return
        // Normalize snake_case→camelCase (as handleLoadFull) so cached
        // selection updates and merged decoded view stays consistent.
        const normalized = {
          ...full,
          decodedType: full.decoded_type,
          decodeError: full.decode_error,
          decodedUnknownFields: full.decoded_unknown_fields,
          decodedValidBytes: full.decoded_valid_bytes,
          decodedAuto: full.decoded_auto,
          decodedSourceId: full.decoded_source_id,
        } as SelectedMessage
        setFullMessage(normalized)
        resendMessage = normalized
        resendDecoded =
          typeof normalized.decoded === 'object' ? normalized.decoded : undefined
      } catch (err: unknown) {
        toast.error(`Failed to load full payload: ${getErrorMessage(err)}`)
        return
      }
    }

    if (!savedMapping && (picked || resendMessage.decodedAuto)) {
      toast.error('Save the detected type as a mapping first, so the publish form encodes your edit as Protobuf')
      return
    }
    if (decodeNotes?.validBytes || resendMessage.decodedValidBytes) {
      toast.error('Only part of this payload decoded, so resending it would drop the rest')
      return
    }

    const subjects = streamDetail?.subjects ?? []
    // Resolve subject to a configured stream pattern (first match), else
    // inferred — mirrors getSubjectPattern below.
    const resolvePattern = (subject: string): string => {
      for (const p of subjects) {
        if (subjectMatchesPattern(subject, p)) return p
      }
      return getPatternFromSubject(subject)
    }
    const draft = buildResendDraft(
      {
        subject: resendMessage.subject,
        dataBase64: resendMessage.data_base64,
        decoded: resendDecoded,
        headers: resendMessage.headers,
      },
      resolvePattern,
    )
    // Binary (non-UTF-8) payload with no decoded form can't be edited as text —
    // abort vs loading replacement-char garbage.
    if (draft.binaryUndecodable) {
      toast.error('Cannot edit & resend a binary payload — no text or decoded representation available')
      return
    }
    onResend(draft)
    toast.success('Loaded into publish form')
  }, [
    message,
    decodedData,
    jsonData,
    onResend,
    streamDetail?.subjects,
    isTruncated,
    connectionId,
    streamName,
    selectedMessage?.sequence,
    picked,
    savedMapping,
    decodeNotes?.validBytes,
  ])

  // Subject pattern from stream config, else inferred.
  const getSubjectPattern = (subject: string): string => {
    if (!streamDetail?.subjects || streamDetail.subjects.length === 0) {
      return getPatternFromSubject(subject)
    }

    for (const pattern of streamDetail.subjects) {
      if (subjectMatchesPattern(subject, pattern)) {
        return pattern
      }
    }

    return getPatternFromSubject(subject)
  }

  // Reset decode state on message change, applying server-decoded data if
  // present.
  useEffect(() => {
    if (message?.decoded && message?.decodedType) {
      setDecodedData(message.decoded)
      setSelectedProtoType(message.decodedType)
      setHasDecodedForType(message.decodedType)
      setDecodeNotes({ unknownCount: message.decodedUnknownFields ?? 0, validBytes: message.decodedValidBytes })
    } else {
      setDecodedData(null)
      setSelectedProtoType('')
      setSelectedSourceId('')
      setSelectedFraming(undefined)
      setSelectedFingerprint(undefined)
      setHasDecodedForType(null)
      setDecodeNotes(null)
    }
    setDecodeError(null)
    setDecoding(false)
  }, [selectedMessage?.id, message?.decoded, message?.decodedType, message?.decodedUnknownFields, message?.decodedValidBytes])

  // Auto-load saved proto type + source for this subject by pattern matching;
  // skip if server already decoded.
  useEffect(() => {
    if (message?.subject && !selectedMessage?.isLive && !message?.decodedType) {
      const match = resolveMapping(message.subject, mappings)
      if (match) {
        setSelectedProtoType(match.messageType)
        setSelectedSourceId(match.sourceId)
        setSelectedFraming(match.framing)
        setSelectedFingerprint(match.pinnedFingerprint)
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [message?.subject, selectedMessage?.id, mappings, message?.decodedType])

  // Auto-decode via gRPC Codec only when server did NOT decode.
  useEffect(() => {
    // Hard guard: skip if server already decoded.
    if (message?.decoded && message?.decodedType) return

    if (
      selectedProtoType &&
      selectedSourceId &&
      message?.data_base64 &&
      !decoding &&
      hasDecodedForType !== selectedProtoType
    ) {
      void runDecode(selectedProtoType, selectedSourceId, selectedFraming, selectedFingerprint)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedProtoType, selectedSourceId, message?.data_base64, hasDecodedForType, selectedMessage?.isLive])

  const runDecode = async (messageType: string, sourceId: string, framing?: Framing, fingerprint?: string) => {
    if (!message?.data_base64) return
    const idAtCall = selectedMessage?.id
    setDecoding(true)
    setDecodeError(null)
    setDecodedData(null)
    setDecodeNotes(null)

    try {
      const result = await decodeMessage({
        data_base64: message.data_base64,
        message_type: messageType,
        source_id: sourceId,
        schema_fingerprint: fingerprint,
        framing,
      })
      if (selectionIdRef.current !== idAtCall) return

      if (result.success && result.decoded) {
        setDecodedData(result.decoded)
        setHasDecodedForType(messageType)
        setDecodeNotes({ unknownCount: result.unknown_fields?.length ?? 0, unknownFields: result.unknown_fields })
      } else if (result.decoded && result.valid_bytes) {
        setDecodedData(result.decoded)
        setHasDecodedForType(messageType)
        setDecodeError(result.error || null)
        setDecodeNotes({ unknownCount: 0, validBytes: result.valid_bytes })
      } else {
        setDecodeError(result.error || 'Failed to decode message')
        setHasDecodedForType(null)
      }
    } catch (err) {
      if (selectionIdRef.current !== idAtCall) return
      setDecodeError(`Decode failed: ${(err as Error).message}`)
      setHasDecodedForType(null)
    } finally {
      if (selectionIdRef.current === idAtCall) setDecoding(false)
    }
  }

  const decodeAs = (candidate: TypeCandidate) => {
    setDetectOpen(false)
    setPicked(candidate)
    setSavedMapping(false)
    setSelectedProtoType(candidate.messageType)
    setSelectedSourceId(candidate.sourceId)
    setSelectedFraming(undefined)
    setSelectedFingerprint(undefined)
    setHasDecodedForType(candidate.messageType)
    void runDecode(candidate.messageType, candidate.sourceId)
  }

  const saveMapping = (messageType: string, sourceId: string, pattern: string) => {
    createMapping(
      { pattern, messageType, sourceId },
      {
        onSuccess: () => {
          setDetectOpen(false)
          setSavedMapping(true)
          toast.success(`Mapped ${pattern} to ${messageType}`)
        },
        onError: (err) => toast.error(`Failed to save the mapping: ${getErrorMessage(err)}`),
      },
    )
  }

  const willAutoDecode = useMemo(() => {
    if (message?.decoded && message?.decodedType) return false
    if (!message?.data_base64) return false
    if (selectedProtoType && selectedSourceId) return true
    return !selectedMessage?.isLive && !!message?.subject && resolveMapping(message.subject, mappings) != null
  }, [
    message?.decoded,
    message?.decodedType,
    message?.data_base64,
    message?.subject,
    selectedProtoType,
    selectedSourceId,
    mappings,
    selectedMessage?.isLive,
  ])

  if (!selectedMessage) {
    return (
      <div className="h-full flex items-center justify-center text-content-tertiary">
        <div className="text-center">
          <DocumentIcon className="mx-auto h-12 w-12 text-content-muted mb-4" />
          <p className="text-sm">Select a message to view details</p>
        </div>
      </div>
    )
  }

  const displayMessage = message
  const shownType = selectedProtoType || selectedMessage?.decodedType
  const serverGuess =
    message?.decodedAuto && message.decodedType && message.decodedSourceId && !picked
      ? { messageType: message.decodedType, sourceId: message.decodedSourceId }
      : null
  const guess = savedMapping ? null : (picked ?? serverGuess)
  const canDetect = message?.content_type === 'binary' && !savedMapping && (!shownType || !!guess)

  // Divider between the nav pair and the action icons — only when both sides render.
  const showActionSeparator =
    !!navigation &&
    !!displayMessage &&
    ((!!streamName && !!displayMessage.sequence) || (!readOnly && !!onResend && !!displayMessage.subject))

  return (
    <div className="flex flex-col h-full">
      {/* Header */}
      <div className="p-4 bg-surface-primary border-b">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 mb-2">
          <div className="flex items-center gap-2 min-w-0">
            <h2 className="text-lg font-semibold text-content-primary whitespace-nowrap">
              {displayMessage?.sequence ? `Message #${sequenceLabel(displayMessage)}` : 'Live Message'}
            </h2>
            {displayMessage?.isLive && (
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
                  : 'No stream sequence — switch the live subscription mode to JetStream in Settings'}>
                  <button
                    type="button"
                    onClick={navigation.goPrev}
                    disabled={navigation.prevDisabled}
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
                  : 'No stream sequence — switch the live subscription mode to JetStream in Settings'}>
                  <button
                    type="button"
                    onClick={navigation.goNext}
                    disabled={navigation.nextDisabled}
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
            {streamName && sequence && displayMessage && (
              <BookmarkButton
                connectionId={connectionId!}
                streamName={streamName}
                sequence={sequence}
                subject={displayMessage.subject}
                dataPreview={jsonData ? stringifyJson(jsonData).slice(0, 100) : displayMessage.data_base64?.slice(0, 100)}
              />
            )}
            {!readOnly && onResend && displayMessage?.subject && (
              <Tooltip
                content={
                  truncatedForGood
                    ? 'Only the start of this message reached the feed, so it cannot be resent intact'
                    : 'Edit & resend: load this message into the publish form'
                }
              >
                <button
                  type="button"
                  onClick={() => void handleResend()}
                  disabled={truncatedForGood}
                  aria-label="Resend message"
                  data-testid="resend-message"
                  className="p-1.5 rounded-md text-content-muted hover:text-accent hover:bg-accent-light transition-colors disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-content-muted"
                >
                  <RefreshIcon className="w-4 h-4" />
                </button>
              </Tooltip>
            )}
            {!readOnly && onReply && displayMessage?.reply && (
              <Tooltip
                content={
                  isJetStreamControlReply(displayMessage.reply)
                    ? 'This message came from a JetStream consumer: a reply would acknowledge it, so Reply is off'
                    : `Reply to the waiting request on ${displayMessage.reply}`
                }
              >
                <button
                  type="button"
                  onClick={() => onReply(displayMessage)}
                  disabled={isJetStreamControlReply(displayMessage.reply)}
                  aria-label="Reply to message"
                  data-testid="reply-message"
                  className="p-1.5 rounded-md text-content-muted hover:text-accent hover:bg-accent-light transition-colors disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-content-muted"
                >
                  <ReplyIcon className="w-4 h-4" />
                </button>
              </Tooltip>
            )}
            {!readOnly && streamName && sequence && !displayMessage?.isLive && (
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
            className="font-mono cursor-pointer hover:bg-surface-hover rounded px-1 -mx-1 transition-colors truncate min-w-0"
            onClick={() => {
              if (displayMessage?.subject) {
                void copyText(displayMessage.subject)
              }
            }}
            title="Click to copy subject"
          >
            {displayMessage?.subject || '—'}
          </button>
          <span className="mx-2">•</span>
          <span className="whitespace-nowrap">{formatBytes(displayMessage?.data_size || 0)}</span>
          <span className="mx-2">•</span>
          <span className="whitespace-nowrap">
            {displayMessage?.timestamp ? formatDateTime(displayMessage.timestamp) : '—'}
          </span>
          {isTruncated && (
            <>
              <span className="mx-2">•</span>
              <span
                className="px-2 py-0.5 text-xs font-medium bg-status-warning-light text-amber-800 rounded-full"
                title={
                  canLoadFull
                    ? `Server truncated this preview to keep the list response small. Original size: ${formatBytes(displayMessage?.data_size ?? 0)}.`
                    : `The live feed keeps only the start of large messages, and core NATS keeps no copy. Original size: ${formatBytes(displayMessage?.data_size ?? 0)}.`
                }
              >
                Preview
              </span>
              {canLoadFull && (
                <button
                  type="button"
                  disabled={loadingFull}
                  onClick={handleLoadFull}
                  className="ml-2 text-xs font-medium text-accent hover:text-accent-text disabled:opacity-50"
                >
                  {loadingFull ? 'Loading…' : 'Load full payload'}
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
      </div>

      {displayMessage?.exact_sequence && (
        <p className="px-4 py-2 border-b bg-status-warning-bg text-xs text-status-warning-text" data-testid="inexact-sequence">
          {inexactSequenceText(displayMessage.exact_sequence)}
        </p>
      )}

      {streamName && connectionId && sequence && displayMessage ? (
        <MessageConsumers
          connectionId={connectionId}
          streamName={streamName}
          message={{ sequence, subject: displayMessage.subject, timestamp: displayMessage.timestamp }}
        />
      ) : null}

      {/* Proto Type Info - hide for JSON messages without proto type */}
      {message?.content_type !== 'json' || selectedProtoType || selectedMessage?.decodedType ? (
        <div className="px-4 py-3 bg-surface-secondary border-b">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-xs font-medium text-content-tertiary">Proto Type:</span>
              {shownType ? (
                <>
                  <span className="text-sm font-mono text-accent bg-accent-light px-2 py-1 rounded truncate">
                    {shownType}
                  </span>
                  {serverGuess && !savedMapping && (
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
                  {onOpenMappings && displayMessage?.subject && (
                    <button
                      onClick={() => onOpenMappings(getSubjectPattern(displayMessage.subject))}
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
                  onClick={() => saveMapping(guess.messageType, guess.sourceId, getPatternFromSubject(message!.subject))}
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

          {!decodeNotes?.validBytes &&
            (decodeError ||
              (selectedMessage?.decodeError && !decodedData && !message?.decoded && !willAutoDecode && !decoding)) && (
              <ErrorAlert message={decodeError || selectedMessage?.decodeError || ''} className="mt-2" />
            )}
          {decodedData != null && !decoding && (
            <DecodeNotices
              notes={decodeNotes}
              messageType={selectedProtoType || selectedMessage?.decodedType || ''}
              totalBytes={displayMessage?.data_size ?? 0}
              error={decodeError || message?.decodeError}
            />
          )}
        </div>
      ) : null}

      {/* Content — truncate notice renders INSIDE PayloadViewer so it sits next to the partial data it describes. */}
      <div className="flex-1 overflow-hidden">
        {message ? (
          <PayloadViewer
            rawData={message.data_base64}
            decodedData={decodedData}
            jsonData={jsonData}
            headers={message.headers}
            defaultMode={decodedData ? 'decoded' : decoding ? 'decoded' : message.content_type === 'json' ? 'json' : 'raw'}
            isDecoding={decoding}
            jsonIndentSize={display.jsonIndentSize}
            truncated={isTruncated}
            truncatedFullSize={displayMessage?.data_size}
            onLoadFull={canLoadFull ? handleLoadFull : undefined}
            loadingFull={loadingFull}
            loadFullError={loadFullError}
          />
        ) : null}
      </div>

      {detectOpen && message && (
        <DetectTypeDialog
          dataBase64={message.data_base64}
          subject={message.subject}
          saving={savingMapping}
          onClose={() => setDetectOpen(false)}
          onUse={decodeAs}
          onSave={(c, pattern) => {
            decodeAs(c)
            saveMapping(c.messageType, c.sourceId, pattern)
          }}
        />
      )}

      {sequence && (
        <MessageDeleteDialog
          isOpen={deleteOpen}
          sequence={sequence}
          defaultSecure={behavior.secureDeleteDefault}
          isPending={deleting}
          onCancel={() => setDeleteOpen(false)}
          onConfirm={({ secure, dontAskAgain }) => {
            if (dontAskAgain) deleteConfirmation.disable()
            void performDelete(secure)
          }}
        />
      )}
    </div>
  )
}

export default memo(UnifiedMessageViewer)
