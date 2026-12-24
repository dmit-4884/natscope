import { useState, useEffect, useMemo, useRef } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { CONNECTION_QUERY_PREFIX } from '@/hooks/useConnectionQuery'
import { useStillCurrent } from '@/hooks/useStillCurrent'
import { useSubmit } from '@/hooks/useSubmit'
import { onSubmitShortcut } from '@/hooks/submitShortcut'
import { toast } from '@/utils/toast'
import { describeFailure, getErrorMessage } from '@/api/errors'
import { publishMessage, validateJSON, type PublishRequest, type ValidationResult } from '@/api/publish'
import { getProtoMessageExample } from '@/api/proto'
import { getMessages } from '@/api/messages'
import { formatBytes } from '@/utils/formatters'
import { useTypeDescription } from '@/contexts/proto'
import { isMappingChanged } from '@/api/configChanged'
import { mappingKeys, useSubjectMapping } from '@/contexts/mappings'
import { streamKeys } from '@/contexts/streams'
import { DraftNotKept } from '@/components/common/DraftNotKept'
import { MappingLookupNotice } from '@/components/common/MappingLookupNotice'
import TemplateJsonEditor from '@/components/common/TemplateJsonEditor'
import { draftPayload } from '@/components/messages/resend'
import { Alert } from '@/components/ui'
import type { Draft } from '@/stores/drafts/draftStore'
import { EMPTY_PUBLISH_OPTIONS, type MessageDraft } from '@/stores/drafts/publishDraft'
import { decodeBase64ToText } from '@/utils/base64'
import { jsonSyntaxError, processHelpers } from '@/utils/helpers'
import { headersOfRows } from '@/utils/messageHeaders'
import { plural } from '@/utils/plural'
import { SubjectDropdown } from './publish/SubjectDropdown'
import { EditableSubject } from './publish/EditableSubject'
import { HeadersEditor, type HeaderEntry } from './publish/HeadersEditor'
import { headerNameError } from './publish/headerValidation'
import { checkPayload } from './publish/payloadCheck'
import { PayloadNote } from './publish/PayloadNote'
import { OriginalNotice } from './publish/OriginalNotice'
import { base64Size, storedPayload } from './publish/originalPayload'
import { EncodingModeSelector } from './publish/EncodingModeSelector'
import { encodingBlocker } from './publish/encodingBlocker'
import { ValidationResultDisplay } from './publish/ValidationResultDisplay'
import { TemplateMenu } from './publish/TemplateMenu'
import { PublishActionBar, type ValidationState } from './publish/PublishActionBar'
import {
  hasWildcards,
  parsePattern,
  buildSubject,
  countWildcards,
  streamPatternError,
  streamSubjectError,
  wildcardValuesFit,
} from './publish/subjectPatternUtils'
import { headerBytes, sentHeaders } from './publish/expectedStream'
import { JetStreamOptions } from './publish/JetStreamOptions'
import {
  INCREMENT_HEADER,
  buildOptionHeaders,
  isIncrement,
  isRepeating,
  type OptionAvailability,
} from './publish/publishOptions'

interface PublishContentProps {
  /** What the stream takes; undefined until it is known. */
  subjects?: string[]
  connectionId: string
  /** Told in the outcome of a publish, which may come after a switch to another connection. */
  connectionName?: string
  streamName: string
  /** The stream is not there: the message stays to be copied. */
  streamGone?: 'deleted' | 'missing' | null
  subjectPattern: string
  onSubjectPatternChange: (pattern: string) => void
  draft: MessageDraft
  onDraftChange: (change: Partial<MessageDraft>) => void
  savedIn?: Draft<MessageDraft>['savedIn']
  /** Stream max_msg_size in bytes (0/undefined = unlimited). */
  maxMsgSize?: number
  /** The stream has No Ack on: NATS never confirms a message. */
  withoutAck?: boolean
  onOpenMappings?: (subjectPattern: string, type?: { messageType: string }) => void
  /** Why each JetStream publish option is unavailable on this stream/server. */
  jetStreamOptions?: OptionAvailability
}

/** A draft of the user's own, made from no stored message. */
const NOT_STORED = { original: undefined, literal: undefined, leftOut: undefined }
const NOTHING_WRONG = { error: null, note: null }

const listsOf = (headers: Record<string, string>) => Object.fromEntries(Object.entries(headers).map(([name, value]) => [name, [value]]))

const AUTO_VALIDATE_DEBOUNCE_MS = 600
/** Somebody may change the schema while the form is open. */
const SCHEMA_REFRESH_MS = 10_000
const HELPER_JSON_DEBOUNCE_MS = 200

export default function PublishContent({
  subjects,
  connectionId,
  connectionName,
  streamName,
  streamGone = null,
  subjectPattern,
  onSubjectPatternChange,
  draft,
  onDraftChange,
  savedIn = 'tab',
  maxMsgSize,
  withoutAck = false,
  onOpenMappings,
  jetStreamOptions,
}: PublishContentProps) {
  const { wildcards: wildcardValues, messageJson, headers, encoding: encodingMode, options: publishOptions, literal } = draft
  /** The stored payload, when it goes out as it is. */
  const asStored = storedPayload(draft)
  const [helperJsonCheck, setHelperJsonCheck] = useState<{ value: string; error: string | null } | null>(null)
  const [exampleLoading, setExampleLoading] = useState(false)
  const [prefillLoading, setPrefillLoading] = useState(false)
  const [validationResult, setValidationResult] = useState<ValidationResult | null>(null)
  const [validating, setValidating] = useState(false)
  const [loadedTemplate, setLoadedTemplate] = useState<{ name: string; subject: string; messageType: string } | null>(null)

  const setMessageJson = (json: string) => onDraftChange({ messageJson: json })
  const setHeaders = (next: HeaderEntry[]) => onDraftChange({ headers: next })

  const queryClient = useQueryClient()

  const patternHasWildcards = useMemo(() => hasWildcards(subjectPattern), [subjectPattern])
  const patternSegments = useMemo(() => parsePattern(subjectPattern), [subjectPattern])
  const finalSubject = useMemo(
    () => (subjectPattern ? buildSubject(subjectPattern, wildcardValues) : ''),
    [subjectPattern, wildcardValues],
  )
  const unfilledWildcards = useMemo(() => {
    const slots = countWildcards(subjectPattern)
    let missing = 0
    for (let i = 0; i < slots; i++) {
      if (!(wildcardValues[i] ?? '').trim()) missing++
    }
    return missing
  }, [subjectPattern, wildcardValues])
  /** The subject to look things up by: the one to publish to, or the pattern while a wildcard is empty. */
  const lookupSubject = unfilledWildcards === 0 ? finalSubject : subjectPattern

  const {
    messageType: mappedMessageType,
    sourceId: mappedSourceId,
    framing: mappedFraming,
    pinnedFingerprint: mappedFingerprint,
    lookup: mappingLookup,
    lookupError,
    retryLookup,
  } = useSubjectMapping(lookupSubject || null)
  const isJsonMode = encodingMode === 'json' || (encodingMode === 'auto' && mappingLookup === 'ready' && !mappedMessageType)
  const messageType = isJsonMode ? undefined : mappedMessageType
  const sourceId = isJsonMode ? undefined : mappedSourceId ?? undefined
  const schemaFingerprint = isJsonMode ? undefined : mappedFingerprint

  const valuesFit = useMemo(() => wildcardValuesFit(subjectPattern, wildcardValues), [subjectPattern, wildcardValues])
  const subjectError = useMemo(
    () =>
      !subjectPattern
        ? null
        : unfilledWildcards === 0 && valuesFit
          ? streamSubjectError(finalSubject, subjects)
          : streamPatternError(subjectPattern, subjects),
    [subjectPattern, unfilledWildcards, valuesFit, finalSubject, subjects],
  )

  const payloadBytes = useMemo(
    () => (asStored === undefined ? new TextEncoder().encode(messageJson).length : base64Size(asStored)),
    [asStored, messageJson],
  )
  const startDraftWork = useStillCurrent([connectionId, streamName, lookupSubject, messageJson])

  const handleWildcardChange = (index: number, value: string) => {
    const wildcards = Array.from({ length: countWildcards(subjectPattern) }, (_, i) => wildcardValues[i] ?? '')
    wildcards[index] = value
    onDraftChange({ wildcards })
  }

  const { data: protoDescription, isLoading: protoLoading } = useTypeDescription(sourceId ?? null, messageType ?? null, true, schemaFingerprint, SCHEMA_REFRESH_MS)
  const protoMessage = protoDescription?.messages[0]

  const publishMutation = useMutation({
    mutationFn: ({ request }: { request: PublishRequest; streamName: string; on: string; repeats: boolean }) => publishMessage(request),
    onSuccess: (response, { on, request, repeats }) => {
      if (request.without_ack) {
        toast.success(`Message sent to ${response.stream}${on}. The stream has No Ack on, so NATS does not confirm it.`)
        return
      }
      const counter = response.counter_value !== undefined ? ` · counter is now ${response.counter_value}` : ''
      toast.success(`Message published to ${response.stream}${on}, sequence: ${response.sequence}${counter}`)
      if (repeats) toast.info(`The schedule runs until you delete message #${response.sequence}.`)
      if (response.duplicate) {
        toast.warning('Message was a duplicate (matched Nats-Msg-Id within the dedup window)')
      }
      if (response.history_error) {
        toast.warning(`The message is published but missing from the publish history: ${response.history_error}`)
      }
    },
    onError: (error, { streamName: stream, on }) => {
      toast.error(describeFailure(`publish to ${stream}${on}`, error))
      if (isMappingChanged(error)) void queryClient.invalidateQueries({ queryKey: mappingKeys.all })
    },
    // After an error too: a publish that timed out may still have reached the stream.
    onSettled: (response, _error, sent) => {
      const connection = sent.request.connection_id
      const stream = response?.stream ?? sent.streamName
      queryClient.invalidateQueries({ queryKey: [CONNECTION_QUERY_PREFIX, connection, 'publishHistory'] })
      queryClient.invalidateQueries({ queryKey: streamKeys.messages(connection, stream) })
      queryClient.invalidateQueries({ queryKey: streamKeys.detail(connection, stream) })
    },
  })

  useEffect(() => {
    if (!messageJson.includes('{{')) return
    const timer = setTimeout(
      () => setHelperJsonCheck({ value: messageJson, error: jsonSyntaxError(messageJson, literal) }),
      HELPER_JSON_DEBOUNCE_MS,
    )
    return () => clearTimeout(timer)
  }, [messageJson, literal])

  const jsonError = useMemo(() => {
    if (!messageJson.includes('{{')) return jsonSyntaxError(messageJson)
    return helperJsonCheck?.value === messageJson ? helperJsonCheck.error : null
  }, [messageJson, helperJsonCheck])
  const payload = asStored === undefined ? checkPayload(messageJson, jsonError, messageType ?? undefined) : NOTHING_WRONG

  const handleUseExample = async () => {
    if (!mappedMessageType || !mappedSourceId) return
    const isCurrent = startDraftWork()
    setExampleLoading(true)
    try {
      const response = await getProtoMessageExample(mappedSourceId, mappedMessageType, mappedFingerprint)
      if (!isCurrent()) {
        toast.info('The draft changed, so the example was not loaded')
        return
      }
      setMessageJson(JSON.stringify(response.example, null, 2))
    } catch (error) {
      toast.error(`Failed to generate example: ${getErrorMessage(error)}`)
    } finally {
      setExampleLoading(false)
    }
  }

  // Prefill the editor from the latest message on this subject (falls back to
  // raw pattern if wildcards unfilled).
  const handlePrefillFromLast = async () => {
    if (!subjectPattern) return
    const isCurrent = startDraftWork()
    setPrefillLoading(true)
    try {
      const res = await getMessages(streamName, {
        connection_id: connectionId,
        subject_filter: lookupSubject,
        direction: 'backward',
        limit: 1,
        max_payload_bytes: 0,
      })
      const msg = res.messages[0]
      if (!msg) {
        toast.info(`No messages found for ${lookupSubject} yet`)
        return
      }
      if (!isCurrent()) {
        toast.info(`The draft changed, so message #${msg.sequence} was not loaded`)
        return
      }
      onDraftChange(
        draftPayload({ dataBase64: msg.data_base64, decoded: msg.decoded, decodedAuto: msg.decoded_auto, decodeNotes: msg.decode_notes }),
      )
      toast.success(`Loaded message #${msg.sequence} from ${msg.subject}`)
    } catch (error) {
      toast.error(`Failed to load last message: ${getErrorMessage(error)}`)
    } finally {
      setPrefillLoading(false)
    }
  }

  // Debounced proto-schema auto-validation (proto mode); seq counter drops
  // stale responses.
  const validateSeqRef = useRef(0)
  useEffect(() => {
    if (!messageType || !sourceId || jsonError || !messageJson.trim()) {
      validateSeqRef.current++
      setValidating(false)
      setValidationResult(null)
      return
    }
    const seq = ++validateSeqRef.current
    const timer = setTimeout(async () => {
      // Flip the badge on only when the debounced call starts, so "Validating…"
      // doesn't flash on every keystroke.
      setValidating(true)
      try {
        // As typed, so that a line in the answer is a line of the editor.
        const data = processHelpers(messageJson, undefined, literal)
        const result = await validateJSON({
          message_type: messageType,
          source_id: sourceId,
          schema_fingerprint: schemaFingerprint,
          data,
        })
        if (validateSeqRef.current === seq) setValidationResult(result)
      } catch {
        if (validateSeqRef.current === seq) setValidationResult(null)
      } finally {
        if (validateSeqRef.current === seq) setValidating(false)
      }
    }, AUTO_VALIDATE_DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [messageJson, literal, messageType, sourceId, schemaFingerprint, jsonError, protoDescription])

  const validationState: ValidationState = !messageType
    ? 'none'
    : validating
      ? 'validating'
      : validationResult
        ? validationResult.valid
          ? 'valid'
          : 'invalid'
        : 'none'

  const hasInvalidHeaderName = useMemo(() => headers.some((header) => headerNameError(header) !== null), [headers])

  const headersAsMap = useMemo(() => {
    const out: Record<string, string> = {}
    for (const h of headers) {
      const k = h.key.trim()
      if (k) out[k] = h.value
    }
    return out
  }, [headers])

  const headerValues = useMemo(() => headersOfRows(headers), [headers])
  const incrementMode = isIncrement(publishOptions) || INCREMENT_HEADER in headerValues

  const optionHeaders = useMemo(
    () => buildOptionHeaders(publishOptions, finalSubject, headerValues, subjects),
    [publishOptions, finalSubject, headerValues, subjects],
  )
  const messageBytes =
    payloadBytes + headerBytes(sentHeaders({ ...headerValues, ...listsOf(optionHeaders.headers) }, streamName, incrementMode))
  const oversize = !incrementMode && !!maxMsgSize && maxMsgSize > 0 && messageBytes > maxMsgSize

  const publishDisabledReason = useMemo(() => {
    if (streamGone) return streamGone === 'deleted' ? 'The stream was deleted' : 'There is no such stream on this connection'
    if (!subjectPattern) return 'Select a subject pattern'
    if (!valuesFit || subjectError) return 'Fix the subject above'
    if (unfilledWildcards > 0) return `Fill ${plural(unfilledWildcards, 'wildcard slot')}`
    const encodingBlocked = incrementMode || asStored !== undefined ? null : encodingBlocker(encodingMode, mappingLookup, mappedMessageType)
    if (encodingBlocked) return encodingBlocked
    if (!incrementMode && payload.error) return 'Fix the payload below'
    if (hasInvalidHeaderName) return 'Fix the header names below'
    if (optionHeaders.error) return optionHeaders.error
    return null
  }, [
    streamGone,
    subjectPattern,
    unfilledWildcards,
    valuesFit,
    subjectError,
    incrementMode,
    asStored,
    encodingMode,
    mappingLookup,
    mappedMessageType,
    payload.error,
    hasInvalidHeaderName,
    optionHeaders.error,
  ])

  const canPublish = publishDisabledReason === null

  const handlePublish = async () => {
    if (!canPublish) return
    try {
      const shared: Record<string, string> = {}
      const processedSubject = processHelpers(finalSubject, shared, literal)
      const body = processHelpers(messageJson, shared, literal)
      // Headers share the SAME `shared` map as subject/body so {{uuid}}
      // expands per-publish (else JetStream dedups it away).
      const userHeaders = headersOfRows(headers.map(({ key, value }) => ({ key, value: processHelpers(value, shared, literal) })))
      const options = buildOptionHeaders(publishOptions, processedSubject, userHeaders, subjects)
      if (options.error) {
        toast.error(options.error)
        return
      }

      await publishMutation.mutateAsync({
        streamName,
        on: connectionName ? ` on ${connectionName}` : '',
        repeats: isRepeating(publishOptions),
        request: {
          connection_id: connectionId,
          subject: processedSubject,
          subject_pattern: subjectPattern,
          message_type: incrementMode ? undefined : messageType || undefined,
          source_id: incrementMode ? undefined : sourceId || undefined,
          schema_fingerprint: incrementMode ? undefined : schemaFingerprint,
          framing: incrementMode || !messageType ? undefined : mappedFraming,
          data: incrementMode ? null : asStored !== undefined && !messageType ? (decodeBase64ToText(asStored) ?? body) : body,
          raw_base64: incrementMode ? undefined : asStored,
          headers: { ...userHeaders, ...listsOf(options.headers) },
          stream: streamName,
          without_ack: withoutAck,
          // A stored message goes out byte for byte, whatever its subject is mapped to now.
          from_mapping: !incrementMode && asStored === undefined && encodingMode !== 'json',
        },
      })
    } catch {
      /* toasted by the mutation */
    }
  }
  const { submit: publish } = useSubmit(handlePublish)

  /** The type a loaded template was written for, when the subject is not mapped to it. */
  const unusedType =
    loadedTemplate?.messageType && loadedTemplate.subject === subjectPattern && mappingLookup === 'ready' && loadedTemplate.messageType !== messageType
      ? loadedTemplate
      : null

  const handleAddMapping = () => {
    if (onOpenMappings) {
      onOpenMappings(subjectPattern, unusedType ?? undefined)
    } else {
      toast.info('Add a mapping in the Mappings panel (Cmd+K → Mappings)')
    }
  }

  const handleLoadTemplate = ({
    name,
    subject,
    data,
    headers: tplHeaders,
    wildcards: tplWildcards,
    messageType: tplType,
  }: {
    name: string
    subject: string
    messageType: string
    data: string
    headers: Record<string, string>
    wildcards: string[]
  }) => {
    const previous = { pattern: subjectPattern, draft }
    setLoadedTemplate({ name, subject, messageType: tplType })

    onSubjectPatternChange(subject)
    onDraftChange({
      messageJson: data,
      headers: Object.entries(tplHeaders).map(([key, value]) => ({ key, value })),
      // The saved values fill the slots in turn; slots without one stay empty.
      wildcards: Array.from({ length: countWildcards(subject) }, (_, i) => tplWildcards[i] ?? ''),
      encoding: 'auto',
      options: EMPTY_PUBLISH_OPTIONS,
      ...NOT_STORED,
    })

    toast.success(`Loaded template "${name}"`, {
      action: {
        label: 'Undo',
        onClick: () => {
          onSubjectPatternChange(previous.pattern)
          onDraftChange(previous.draft)
        },
      },
    })
  }

  // Schema-aware key completion in the editor (proto mode only).
  const completionSchema = useMemo(
    () => (messageType && protoDescription ? { messageType, description: protoDescription } : undefined),
    [messageType, protoDescription],
  )

  return (
    <div className="p-4 space-y-4" onKeyDown={onSubmitShortcut(publish)}>
      {streamGone && (
        <Alert
          variant="error"
          title={streamGone === 'deleted' ? 'This stream was deleted' : `Stream "${streamName}" not found`}
          data-testid="publish-stream-gone"
        >
          {streamGone === 'deleted'
            ? `Nothing can be published to ${streamName} any more.`
            : 'It may have been deleted, or it lives on a different server than the one this connection leads to now.'}{' '}
          Your message stays here, so you can copy it.
        </Alert>
      )}
      <DraftNotKept savedIn={savedIn} />
      {subjectPattern && !incrementMode && <OriginalNotice draft={draft} onChange={onDraftChange} />}
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
          <span className="block text-sm font-medium text-gray-700">Subject Pattern</span>
          <TemplateMenu
            subjectPattern={subjectPattern}
            messageType={messageType || ''}
            messageJson={messageJson}
            headers={headersAsMap}
            wildcards={wildcardValues}
            onLoad={handleLoadTemplate}
          />
        </div>
        <SubjectDropdown
          value={subjectPattern}
          options={subjects}
          placeholder="Select Subject Pattern"
          onChange={onSubjectPatternChange}
        />
      </div>

      {!subjectPattern && (
        <div className="bg-surface-secondary rounded-lg p-6 text-center">
          <p className="text-content-tertiary">Select a subject to publish a message</p>
        </div>
      )}

      {subjectPattern && (
        <EncodingModeSelector
          encodingMode={encodingMode}
          isJsonMode={isJsonMode}
          messageType={messageType}
          mappedMessageType={mappedMessageType}
          mappingLookup={mappingLookup}
          framing={mappedFraming}
          protoFieldCount={protoMessage?.fields.length}
          onModeChange={(encoding) => onDraftChange({ encoding })}
          onAddMapping={handleAddMapping}
        />
      )}
      {subjectPattern && !incrementMode && encodingMode !== 'json' && mappingLookup === 'failed' && (
        <MappingLookupNotice error={lookupError} onRetry={() => void retryLookup()} onSendRaw={() => onDraftChange({ encoding: 'json' })} />
      )}

      {unusedType && !incrementMode && (
        <Alert variant="warning" data-testid="template-type-unused">
          The template &quot;{unusedType.name}&quot; was written for {unusedType.messageType}, and{' '}
          {messageType
            ? `${lookupSubject} is mapped to ${messageType}, so the message is encoded as that.`
            : mappedMessageType
              ? 'JSON is chosen here, so the message is sent as typed.'
              : `${lookupSubject} has no mapping, so the message is sent as typed.`}{' '}
          {!mappedMessageType && (
            <button type="button" onClick={handleAddMapping} className="underline">
              Add a mapping
            </button>
          )}
        </Alert>
      )}
      {withoutAck && subjectPattern && (
        <Alert variant="info" data-testid="publish-without-ack">
          This stream has No Ack on. NATS confirms no message, so the form cannot tell whether the stream stored it.
        </Alert>
      )}

      {subjectPattern && (
        <>
          {patternHasWildcards && (
            <EditableSubject
              segments={patternSegments}
              wildcardValues={wildcardValues}
              onWildcardChange={handleWildcardChange}
              onValuesChange={(wildcards) => onDraftChange({ wildcards })}
              pattern={subjectPattern}
            />
          )}
          {subjectError && (
            <p className="text-xs text-status-error-text break-all" data-testid="subject-error">
              {subjectError}
            </p>
          )}

          <div className="flex-1 min-h-0">
            <TemplateJsonEditor
              value={messageJson}
              onChange={setMessageJson}
              error={payload.error ?? undefined}
              onUseExample={handleUseExample}
              exampleLoading={exampleLoading}
              exampleDisabled={protoLoading || !mappedMessageType}
              onPrefillFromLast={handlePrefillFromLast}
              prefillLoading={prefillLoading}
              sizeBytes={payloadBytes}
              sizeLimitBytes={maxMsgSize}
              schema={completionSchema}
              height="h-96"
              onSubmit={publish}
            />
            {!incrementMode && <PayloadNote note={payload.note} />}
            {oversize && (
              <div
                className="mt-2 px-3 py-2 bg-status-warning-bg border border-amber-200 rounded-lg text-xs text-amber-800"
                data-testid="payload-oversize-warning"
              >
                The message takes {formatBytes(messageBytes)} with its headers, over this stream&apos;s maximum of{' '}
                {formatBytes(maxMsgSize!)}. NATS will reject it.
              </div>
            )}
            <ValidationResultDisplay result={validationResult} />
            {incrementMode && (
              <p className="mt-2 text-xs text-content-tertiary" data-testid="increment-body-note">
                Counter increments are published without a body; the editor content is not sent.
              </p>
            )}
          </div>

          <HeadersEditor
            headers={headers}
            onAdd={() => setHeaders([...headers, { key: '', value: '' }])}
            onRemove={(index) => setHeaders(headers.filter((_, i) => i !== index))}
            onUpdate={(index, field, value) => setHeaders(headers.map((h, i) => (i === index ? { ...h, [field]: value } : h)))}
          />

          <JetStreamOptions value={publishOptions} onChange={(options) => onDraftChange({ options })} {...jetStreamOptions} />

          <PublishActionBar
            validationState={validationState}
            violationCount={validationResult?.violations?.length ?? 0}
            canPublish={canPublish}
            disabledReason={publishDisabledReason}
            isPublishing={publishMutation.isPending}
            onPublish={publish}
          />
        </>
      )}
    </div>
  )
}
