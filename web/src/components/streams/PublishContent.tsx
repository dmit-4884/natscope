import { useState, useEffect, useMemo, useRef, useCallback } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { CONNECTION_QUERY_PREFIX } from '@/hooks/useConnectionQuery'
import { useStillCurrent } from '@/hooks/useStillCurrent'
import { useSubmit } from '@/hooks/useSubmit'
import { onSubmitShortcut } from '@/hooks/submitShortcut'
import { toast } from '@/utils/toast'
import { getErrorMessage } from '@/api/errors'
import { publishMessage, validateJSON, type PublishRequest, type ValidationResult } from '@/api/publish'
import { getProtoMessageExample } from '@/api/proto'
import { getMessages } from '@/api/messages'
import { formatBytes } from '@/utils/formatters'
import { useTypeDescription } from '@/contexts/proto'
import { useSubjectMapping } from '@/contexts/mappings'
import { streamKeys } from '@/contexts/streams'
import { MappingLookupNotice } from '@/components/common/MappingLookupNotice'
import TemplateJsonEditor from '@/components/common/TemplateJsonEditor'
import { editablePayload } from '@/components/messages/resend'
import { jsonSyntaxError, processHelpers } from '@/utils/helpers'
import { minifyJson } from '@/utils/json'
import { plural } from '@/utils/plural'
import type { Message } from '@/types/nats'
import { SubjectDropdown } from './publish/SubjectDropdown'
import { EditableSubject } from './publish/EditableSubject'
import { HeadersEditor, type HeaderEntry } from './publish/HeadersEditor'
import { isValidHeaderName } from './publish/headerValidation'
import { checkPayload } from './publish/payloadCheck'
import { PayloadNote } from './publish/PayloadNote'
import { EncodingModeSelector, type EncodingMode } from './publish/EncodingModeSelector'
import { encodingBlocker } from './publish/encodingBlocker'
import { ValidationResultDisplay } from './publish/ValidationResultDisplay'
import { TemplateMenu } from './publish/TemplateMenu'
import { PublishActionBar, type ValidationState } from './publish/PublishActionBar'
import {
  hasWildcards,
  parsePattern,
  buildSubject,
  countWildcards,
  streamSubjectError,
  wildcardValuesFit,
} from './publish/subjectPatternUtils'
import { headerBytes, withExpectedStream } from './publish/expectedStream'
import { JetStreamOptions } from './publish/JetStreamOptions'
import {
  EMPTY_PUBLISH_OPTIONS,
  INCREMENT_HEADER,
  buildOptionHeaders,
  isIncrement,
  type OptionAvailability,
  type PublishOptions,
} from './publish/publishOptions'

interface PublishContentProps {
  subjects: string[]
  connectionId: string
  streamName: string
  subjectPattern: string
  onSubjectPatternChange: (pattern: string) => void
  wildcardValues: string[]
  onWildcardValuesChange: (values: string[]) => void
  messageJson: string
  onMessageJsonChange: (json: string) => void
  headers: HeaderEntry[]
  onHeadersChange: (headers: HeaderEntry[]) => void
  /** Stream max_msg_size in bytes (0/undefined = unlimited). */
  maxMsgSize?: number
  onOpenMappings?: (subjectPattern: string) => void
  /** Why each JetStream publish option is unavailable on this stream/server. */
  jetStreamOptions?: OptionAvailability
}

/** Why the message cannot be loaded into the editor without losing a part of it, or null. */
function prefillBlocker(message: Message): string | null {
  const name = `Message #${message.sequence}`
  if (message.decoded_auto) return `${name} has a detected Protobuf type; save it as a mapping first, so the form encodes your edit`
  if (message.decoded_valid_bytes) return `Only a part of message #${message.sequence} decoded, so the form would drop the rest`
  if (editablePayload({ dataBase64: message.data_base64, decoded: message.decoded }).binary) {
    return `${name} is binary and has no text form, so the form cannot hold it`
  }
  return null
}

const AUTO_VALIDATE_DEBOUNCE_MS = 600
const HELPER_JSON_DEBOUNCE_MS = 200

export default function PublishContent({
  subjects,
  connectionId,
  streamName,
  subjectPattern,
  onSubjectPatternChange,
  wildcardValues,
  onWildcardValuesChange,
  messageJson,
  onMessageJsonChange,
  headers,
  onHeadersChange,
  maxMsgSize,
  onOpenMappings,
  jetStreamOptions,
}: PublishContentProps) {
  const [publishOptions, setPublishOptions] = useState<PublishOptions>(EMPTY_PUBLISH_OPTIONS)
  const [helperJsonCheck, setHelperJsonCheck] = useState<{ value: string; error: string | null } | null>(null)
  const [exampleLoading, setExampleLoading] = useState(false)
  const [prefillLoading, setPrefillLoading] = useState(false)
  const [validationResult, setValidationResult] = useState<ValidationResult | null>(null)
  const [validating, setValidating] = useState(false)
  const [encodingMode, setEncodingMode] = useState<EncodingMode>('auto')

  const addHeader = useCallback(
    () => onHeadersChange([...headers, { key: '', value: '' }]),
    [headers, onHeadersChange],
  )
  const removeHeader = useCallback(
    (index: number) => onHeadersChange(headers.filter((_, i) => i !== index)),
    [headers, onHeadersChange],
  )
  const updateHeader = useCallback(
    (index: number, field: 'key' | 'value', val: string) =>
      onHeadersChange(headers.map((h, i) => (i === index ? { ...h, [field]: val } : h))),
    [headers, onHeadersChange],
  )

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
    () => (subjectPattern && unfilledWildcards === 0 && valuesFit ? streamSubjectError(finalSubject, subjects) : null),
    [subjectPattern, unfilledWildcards, valuesFit, finalSubject, subjects],
  )

  const payloadBytes = useMemo(() => new TextEncoder().encode(messageJson).length, [messageJson])
  const startDraftWork = useStillCurrent([connectionId, streamName, lookupSubject, messageJson])

  const handlePatternChange = (pattern: string) => {
    onSubjectPatternChange(pattern)
    onWildcardValuesChange(new Array(countWildcards(pattern)).fill(''))
  }

  const handleWildcardChange = (index: number, value: string) => {
    const newValues = [...wildcardValues]
    newValues[index] = value
    onWildcardValuesChange(newValues)
  }

  const { data: protoDescription, isLoading: protoLoading } = useTypeDescription(sourceId ?? null, messageType ?? null, true, schemaFingerprint)
  const protoMessage = protoDescription?.messages[0]

  const publishMutation = useMutation({
    mutationFn: ({ request }: { request: PublishRequest; streamName: string }) => publishMessage(request),
    onSuccess: (response) => {
      const counter = response.counter_value !== undefined ? ` · counter is now ${response.counter_value}` : ''
      toast.success(`Message published to ${response.stream}, sequence: ${response.sequence}${counter}`)
      if (response.duplicate) {
        toast.warning('Message was a duplicate (matched Nats-Msg-Id within the dedup window)')
      }
    },
    onError: (error) => toast.error(`Error: ${getErrorMessage(error)}`),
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
    setValidationResult(null)
  }, [subjectPattern])

  useEffect(() => {
    if (!messageJson.includes('{{')) return
    const timer = setTimeout(
      () => setHelperJsonCheck({ value: messageJson, error: jsonSyntaxError(messageJson) }),
      HELPER_JSON_DEBOUNCE_MS,
    )
    return () => clearTimeout(timer)
  }, [messageJson])

  const jsonError = useMemo(() => {
    if (!messageJson.includes('{{')) return jsonSyntaxError(messageJson)
    return helperJsonCheck?.value === messageJson ? helperJsonCheck.error : null
  }, [messageJson, helperJsonCheck])
  const payload = checkPayload(messageJson, jsonError, messageType ?? undefined)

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
      onMessageJsonChange(JSON.stringify(response.example, null, 2))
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
      const blocked = prefillBlocker(msg)
      if (blocked) {
        toast.error(blocked)
        return
      }
      onMessageJsonChange(editablePayload({ dataBase64: msg.data_base64, decoded: msg.decoded }).text)
      if (msg.decoded_unknown_fields) {
        toast.warning(
          `Loaded message #${msg.sequence} without ${plural(msg.decoded_unknown_fields, 'field')} the schema does not know`,
        )
      } else {
        toast.success(`Loaded message #${msg.sequence} from ${msg.subject}`)
      }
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
        const data = minifyJson(processHelpers(messageJson))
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
  }, [messageJson, messageType, sourceId, schemaFingerprint, jsonError])

  const validationState: ValidationState = !messageType
    ? 'none'
    : validating
      ? 'validating'
      : validationResult
        ? validationResult.valid
          ? 'valid'
          : 'invalid'
        : 'none'

  const hasInvalidHeaderName = useMemo(
    () => headers.some((h) => h.key.trim().length > 0 && !isValidHeaderName(h.key.trim())),
    [headers],
  )

  const headersAsMap = useMemo(() => {
    const out: Record<string, string> = {}
    for (const h of headers) {
      const k = h.key.trim()
      if (k) out[k] = h.value
    }
    return out
  }, [headers])

  const incrementMode = isIncrement(publishOptions) || INCREMENT_HEADER in headersAsMap

  const optionHeaders = useMemo(
    () => buildOptionHeaders(publishOptions, finalSubject, headersAsMap),
    [publishOptions, finalSubject, headersAsMap],
  )
  const messageBytes =
    payloadBytes + headerBytes(withExpectedStream({ ...headersAsMap, ...optionHeaders.headers }, streamName))
  const oversize = !incrementMode && !!maxMsgSize && maxMsgSize > 0 && messageBytes > maxMsgSize

  const publishDisabledReason = useMemo(() => {
    if (!subjectPattern) return 'Select a subject pattern'
    if (unfilledWildcards > 0) return `Fill ${plural(unfilledWildcards, 'wildcard slot')}`
    if (!valuesFit || subjectError) return 'Fix the subject above'
    const encodingBlocked = incrementMode ? null : encodingBlocker(encodingMode, mappingLookup, mappedMessageType)
    if (encodingBlocked) return encodingBlocked
    if (!incrementMode && payload.error) return 'Fix the payload below'
    if (hasInvalidHeaderName) return 'Fix the invalid header name below'
    if (optionHeaders.error) return optionHeaders.error
    return null
  }, [
    subjectPattern,
    unfilledWildcards,
    valuesFit,
    subjectError,
    incrementMode,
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
      const processedSubject = processHelpers(finalSubject, shared)
      const body = processHelpers(messageJson, shared)
      const isJson = body.trim() !== '' && jsonSyntaxError(body) === null
      const data = incrementMode ? null : isJson ? minifyJson(body) : body
      // Headers share the SAME `shared` map as subject/body so {{uuid}}
      // expands per-publish (else JetStream dedups it away).
      const userHeaders = Object.fromEntries(
        headers.filter((h) => h.key.trim()).map((h) => [h.key.trim(), processHelpers(h.value, shared)]),
      )
      const options = buildOptionHeaders(publishOptions, processedSubject, userHeaders)
      if (options.error) {
        toast.error(options.error)
        return
      }

      await publishMutation.mutateAsync({
        streamName,
        request: {
          connection_id: connectionId,
          subject: processedSubject,
          subject_pattern: subjectPattern,
          message_type: incrementMode ? undefined : messageType || undefined,
          source_id: incrementMode ? undefined : sourceId || undefined,
          schema_fingerprint: incrementMode ? undefined : schemaFingerprint,
          framing: incrementMode || !messageType ? undefined : mappedFraming,
          data,
          headers: withExpectedStream({ ...userHeaders, ...options.headers }, streamName),
        },
      })
    } catch {
      /* toasted by the mutation */
    }
  }
  const { submit: publish } = useSubmit(handlePublish)

  const handleAddMapping = () => {
    if (onOpenMappings) {
      onOpenMappings(subjectPattern)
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
  }: {
    name: string
    subject: string
    data: string
    headers: Record<string, string>
    wildcards: string[]
  }) => {
    // Snapshot current draft for the toast's Undo.
    const prev = {
      pattern: subjectPattern,
      wildcards: [...wildcardValues],
      messageJson,
      headers: headers.map((h) => ({ ...h })),
    }

    onSubjectPatternChange(subject)
    onMessageJsonChange(data)
    onHeadersChange(Object.entries(tplHeaders).map(([key, value]) => ({ key, value })))
    // Resize wildcard array to the new pattern's slots, fill positionally from
    // template; trailing slots stay empty.
    const slotCount = countWildcards(subject)
    const next = new Array(slotCount).fill('')
    for (let i = 0; i < Math.min(tplWildcards.length, slotCount); i++) next[i] = tplWildcards[i]
    onWildcardValuesChange(next)

    toast.success(`Loaded template "${name}"`, {
      action: {
        label: 'Undo',
        onClick: () => {
          onSubjectPatternChange(prev.pattern)
          onMessageJsonChange(prev.messageJson)
          onHeadersChange(prev.headers)
          onWildcardValuesChange(prev.wildcards)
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
          onChange={handlePatternChange}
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
          protoFieldCount={protoMessage?.fields.length}
          onModeChange={setEncodingMode}
          onAddMapping={handleAddMapping}
        />
      )}
      {subjectPattern && !incrementMode && encodingMode !== 'json' && mappingLookup === 'failed' && (
        <MappingLookupNotice error={lookupError} onRetry={() => void retryLookup()} onSendRaw={() => setEncodingMode('json')} />
      )}

      {subjectPattern && (
        <>
          {patternHasWildcards && (
            <EditableSubject
              segments={patternSegments}
              wildcardValues={wildcardValues}
              onWildcardChange={handleWildcardChange}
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
              onChange={onMessageJsonChange}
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

          <HeadersEditor headers={headers} onAdd={addHeader} onRemove={removeHeader} onUpdate={updateHeader} />

          <JetStreamOptions value={publishOptions} onChange={setPublishOptions} {...jetStreamOptions} />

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
