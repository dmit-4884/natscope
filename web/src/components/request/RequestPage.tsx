import { useEffect, useMemo, useRef, useState } from 'react'
import { useOutletContext } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { getErrorMessage } from '@/api/errors'
import { getProtoMessageExample } from '@/api/proto'
import { isMappingChanged } from '@/api/configChanged'
import { mappingKeys, useMappingItems, useSubjectMapping } from '@/contexts/mappings'
import { useStreamEntities } from '@/contexts/streams'
import { matchSubject } from '@/shared/domain/subjectMatch'
import { cancelRequest, useRequestHistory, useRequestMessage, type RequestEntry } from '@/contexts/messages'
import { useMessageTypes, useTypeDescription } from '@/contexts/proto'
import { useStillCurrent } from '@/hooks/useStillCurrent'
import { useSubmit } from '@/hooks/useSubmit'
import { useRequestDraft, withRecentSubject } from '@/stores/drafts/requestDraft'
import { DraftNotKept } from '@/components/common/DraftNotKept'
import { SubjectAutocomplete } from '@/components/common/SubjectAutocomplete'
import { MappingLookupNotice } from '@/components/common/MappingLookupNotice'
import { PageFrame } from '@/components/common/PageFrame'
import TemplateJsonEditor from '@/components/common/TemplateJsonEditor'
import { Alert, Button, CopyButton, Select } from '@/components/ui'
import { formatTime } from '@/utils/formatters'
import { jsonSyntaxError, processHelpers } from '@/utils/helpers'
import { onSubmitShortcut } from '@/hooks/submitShortcut'
import { headersOfRows, rowsOfHeaders } from '@/utils/messageHeaders'
import { toast } from '@/utils/toast'
import type { ConnectionOutletContext } from '../common/ConnectedLayout'
import { EncodingModeSelector } from '../streams/publish/EncodingModeSelector'
import { encodingBlocker } from '../streams/publish/encodingBlocker'
import { HeadersEditor, type HeaderEntry, type KnownHeaders } from '../streams/publish/HeadersEditor'
import { headerNameError } from '../streams/publish/headerValidation'
import { checkPayload } from '../streams/publish/payloadCheck'
import { PayloadNote } from '../streams/publish/PayloadNote'
import { PublishActionBar } from '../streams/publish/PublishActionBar'
import { TemplateMenu } from '../streams/publish/TemplateMenu'
import { buildSubject, hasWildcards } from '../streams/publish/subjectPatternUtils'
import { ReplyPanel } from './ReplyPanel'
import { RequestHistory } from './RequestHistory'
import {
  REQUEST_TIMEOUT_OPTIONS_MS,
  firstWildcardRange,
  formatTimeout,
  guessReplyType,
  literalSubjectError,
  literalSubjects,
  lookupBySubject,
  requestCliCommand,
} from './requestUtils'

const NO_KNOWN_HEADERS: KnownHeaders = {}
const SUBJECT_INPUT_ID = 'request-subject'
const SUBJECT_ERROR_ID = 'request-subject-error'
const TIMEOUT_SELECT_ID = 'request-timeout'
const TIMEOUT_HINT_ID = 'request-timeout-hint'

const TIMEOUT_OPTIONS = REQUEST_TIMEOUT_OPTIONS_MS.map((ms) => ({ value: String(ms), label: formatTimeout(ms) }))

export default function RequestPage() {
  const { connectionId, handleOpenMappings } = useOutletContext<ConnectionOutletContext>()
  const [draft, updateDraft, draftKept] = useRequestDraft(connectionId)
  const encodingMode = draft.encoding
  const [exampleLoading, setExampleLoading] = useState(false)
  const queryClient = useQueryClient()
  const request = useRequestMessage(connectionId)
  const history = useRequestHistory(connectionId)
  const lastRequest = history[0]?.state
  const pending = lastRequest?.status === 'pending'
  const [historyOpen, setHistoryOpen] = useState(false)
  const [pickedId, setPickedId] = useState<number | null>(null)
  const shownEntry = history.find((entry) => entry.id === pickedId) ?? history[0]
  const shown = shownEntry?.state
  const replySectionRef = useRef<HTMLElement>(null)
  const answeredAt = pending ? 0 : (lastRequest?.submittedAt ?? 0)
  useEffect(() => {
    if (answeredAt) replySectionRef.current?.scrollIntoView?.({ block: 'nearest' })
  }, [answeredAt])

  // An endpoint opened from Services may carry wildcards: select the first one so typing replaces it.
  const openedSubject = useRef(draft.subject)
  useEffect(() => {
    const range = firstWildcardRange(openedSubject.current)
    const input = document.getElementById(SUBJECT_INPUT_ID)
    if (!range || !(input instanceof HTMLInputElement)) return
    input.focus()
    input.setSelectionRange(...range)
  }, [])

  const subject = draft.subject.trim()
  const subjectError = literalSubjectError(subject)

  const { data: mappings = [] } = useMappingItems()
  const subjectOptions = useMemo(
    () => [...new Set([...draft.recentSubjects, ...literalSubjects(mappings.map((m) => m.pattern))])],
    [draft.recentSubjects, mappings],
  )

  const {
    messageType: mappedMessageType,
    sourceId: mappedSourceId,
    framing: mappedFraming,
    pinnedFingerprint: mappedFingerprint,
    lookup: mappingLookup,
    lookupError,
    retryLookup,
  } = useSubjectMapping(subject && !subjectError ? subject : null)
  const serviceType = mappedMessageType ? undefined : lookupBySubject(draft.requestTypes, subject)
  const subjectType = mappedMessageType ?? serviceType?.messageType ?? null
  const subjectSource = mappedMessageType ? mappedSourceId : (serviceType?.sourceId ?? null)
  const isJsonMode = encodingMode === 'json' || (encodingMode === 'auto' && mappingLookup === 'ready' && !subjectType)
  const messageType = isJsonMode ? undefined : subjectType ?? undefined
  const sourceId = isJsonMode ? undefined : subjectSource ?? undefined
  const { data: protoDescription, isLoading: protoLoading } = useTypeDescription(sourceId ?? null, messageType ?? null, true, messageType ? mappedFingerprint : undefined)
  const protoMessage = protoDescription?.messages[0]
  const { messages: protoTypes } = useMessageTypes()

  const payloadSyntaxError = useMemo(() => jsonSyntaxError(draft.payload), [draft.payload])
  const payload = checkPayload(draft.payload, payloadSyntaxError, messageType)
  const payloadBytes = useMemo(() => new TextEncoder().encode(draft.payload).length, [draft.payload])

  const startDraftWork = useStillCurrent([connectionId, subject, draft.payload])

  const hasInvalidHeaderName = draft.headers.some((header) => headerNameError(header) !== null)

  const { streams } = useStreamEntities(connectionId)
  const storedIn = subject && !subjectError ? streams?.find((s) => s.subjects.some((taken) => matchSubject(subject, taken))) : undefined

  const disabledReason = useMemo(() => {
    if (!subject) return 'Enter a subject'
    if (subjectError) return 'Fix the subject above'
    const encodingBlocked = encodingBlocker(encodingMode, mappingLookup, subjectType)
    if (encodingBlocked) return encodingBlocked
    if (payload.error) return 'Fix the payload below'
    if (hasInvalidHeaderName) return 'Fix the header names below'
    return null
  }, [subject, subjectError, encodingMode, mappingLookup, subjectType, payload.error, hasInvalidHeaderName])
  const canSend = disabledReason === null

  const repliedSubject = shown?.variables?.subject ?? subject
  const storedReplyType = lookupBySubject(draft.replyTypes, repliedSubject)
  const decodeAs = storedReplyType ?? guessReplyType(shown?.variables?.message_type, shown?.variables?.source_id, protoTypes)

  const setHeaders = (headers: HeaderEntry[]) => updateDraft({ headers })

  /** The request as it goes out, with the {{helpers}} filled in. */
  const resolveDraft = () => {
    const shared: Record<string, string> = {}
    const headers = headersOfRows(draft.headers.map(({ key, value }) => ({ key, value: processHelpers(value, shared) })))
    return { subject: processHelpers(subject, shared), data: processHelpers(draft.payload, shared), headers, timeout_ms: draft.timeoutMs }
  }

  const handleSend = () => {
    if (!canSend || pending) return
    updateDraft({ recentSubjects: withRecentSubject(draft.recentSubjects, subject) })
    setPickedId(null)
    request.mutate({
      connection_id: connectionId,
      ...resolveDraft(),
      message_type: messageType,
      source_id: sourceId,
      schema_fingerprint: messageType ? mappedFingerprint : undefined,
      framing: messageType ? mappedFraming : undefined,
      from_mapping: encodingMode !== 'json' && !serviceType,
    }, {
      onError: (error) => {
        if (isMappingChanged(error)) void queryClient.invalidateQueries({ queryKey: mappingKeys.all })
      },
    })
  }

  const { submit: send } = useSubmit(handleSend)

  const handleReuse = ({ state }: RequestEntry) => {
    const sent = state.variables
    if (!sent) return
    const prev = { subject: draft.subject, payload: draft.payload, headers: draft.headers, encoding: draft.encoding, timeoutMs: draft.timeoutMs }
    updateDraft({
      subject: sent.subject,
      payload: sent.data,
      headers: rowsOfHeaders(sent.headers),
      encoding: sent.message_type ? 'auto' : 'json',
      ...(sent.timeout_ms ? { timeoutMs: sent.timeout_ms } : {}),
    })
    toast.success('The request is back in the form', { action: { label: 'Undo', onClick: () => updateDraft(prev) } })
  }

  const handleUseExample = async () => {
    if (!subjectType || !subjectSource) return
    const isCurrent = startDraftWork()
    setExampleLoading(true)
    try {
      const response = await getProtoMessageExample(subjectSource, subjectType, mappedFingerprint)
      if (!isCurrent()) {
        toast.info('The request changed, so the example was not loaded')
        return
      }
      updateDraft({ payload: JSON.stringify(response.example, null, 2) })
    } catch (error) {
      toast.error(`Failed to generate example: ${getErrorMessage(error)}`)
    } finally {
      setExampleLoading(false)
    }
  }

  const handleLoadTemplate = ({
    name,
    subject: tplSubject,
    data,
    headers: tplHeaders,
    wildcards,
  }: {
    name: string
    subject: string
    data: string
    headers: Record<string, string>
    wildcards: string[]
  }) => {
    const prev = { subject: draft.subject, payload: draft.payload, headers: draft.headers.map((h) => ({ ...h })) }
    updateDraft({
      subject: hasWildcards(tplSubject) ? buildSubject(tplSubject, wildcards) : tplSubject,
      payload: data,
      headers: Object.entries(tplHeaders).map(([key, value]) => ({ key, value })),
    })
    toast.success(`Loaded template "${name}"`, {
      action: { label: 'Undo', onClick: () => updateDraft(prev) },
    })
  }

  const headersAsMap = useMemo(
    () => Object.fromEntries(draft.headers.filter((h) => h.key.trim()).map((h) => [h.key.trim(), h.value])),
    [draft.headers],
  )

  const completionSchema = useMemo(
    () => (messageType && protoDescription ? { messageType, description: protoDescription } : undefined),
    [messageType, protoDescription],
  )

  return (
    <PageFrame
      className="bg-surface-primary"
      header={
        <div className="px-4 py-3 border-b border-border sm:px-6 sm:pt-4">
          <h1 className="text-lg font-semibold text-content-primary">Request / Reply</h1>
          <p className="hidden text-sm text-content-tertiary mt-0.5 sm:block">
            Send a core NATS request to a service subject and inspect the first reply.
          </p>
        </div>
      }
      bodyProps={{ className: 'xl:overflow-hidden xl:grid xl:grid-cols-2' }}
    >
      <section
        aria-label="Request"
        className="px-4 pt-4 space-y-4 xl:overflow-auto xl:border-r border-border"
        onKeyDown={onSubmitShortcut(send)}
      >
        <DraftNotKept kept={draftKept} />
        <div>
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
            <label htmlFor={SUBJECT_INPUT_ID} className="block text-sm font-medium text-gray-700">
              Subject
            </label>
            <TemplateMenu
              subjectPattern={subject}
              messageType={messageType ?? ''}
              messageJson={draft.payload}
              headers={headersAsMap}
              wildcards={[]}
              onLoad={handleLoadTemplate}
            />
          </div>
          <div className="flex items-start gap-3">
            <div className="flex-1 min-w-0">
              <SubjectAutocomplete
                inputId={SUBJECT_INPUT_ID}
                value={draft.subject}
                onChange={(value) => updateDraft({ subject: value })}
                options={subjectOptions}
                placeholder="svc.echo"
                invalid={!!subjectError}
                describedBy={subjectError ? SUBJECT_ERROR_ID : undefined}
              />
              {subjectError && (
                <p id={SUBJECT_ERROR_ID} className="mt-1 text-xs text-status-error-text" data-testid="request-subject-error">
                  {subjectError}
                </p>
              )}
            </div>
            <div className="w-20 shrink-0 sm:w-28">
              <label htmlFor={TIMEOUT_SELECT_ID} className="sr-only">
                Timeout
              </label>
              <Select
                id={TIMEOUT_SELECT_ID}
                options={TIMEOUT_OPTIONS}
                value={String(draft.timeoutMs)}
                onChange={(e) => updateDraft({ timeoutMs: Number(e.target.value) })}
                aria-describedby={TIMEOUT_HINT_ID}
              />
            </div>
          </div>
          <p id={TIMEOUT_HINT_ID} className="mt-1 text-xs text-content-muted">
            Waits up to {formatTimeout(draft.timeoutMs)} for the first reply.
          </p>
        </div>

        {storedIn && (
          <Alert variant="warning" data-testid="request-is-stored">
            Stream {String(storedIn.name)} collects this subject. It stores the request, and its consumers get it like any other message.
          </Alert>
        )}

        {subject && !subjectError && (
          <EncodingModeSelector
            encodingMode={encodingMode}
            isJsonMode={isJsonMode}
            messageType={messageType}
            mappedMessageType={subjectType}
            mappingLookup={mappingLookup}
            framing={mappedMessageType ? mappedFraming : undefined}
            protoFieldCount={protoMessage?.fields.length}
            onModeChange={(encoding) => updateDraft({ encoding })}
            onAddMapping={() => handleOpenMappings(subject)}
          />
        )}
        {subject && !subjectError && encodingMode !== 'json' && mappingLookup === 'failed' && (
          <MappingLookupNotice
            error={lookupError}
            onRetry={() => void retryLookup()}
            onSendRaw={() => updateDraft({ encoding: 'json' })}
          />
        )}
        {serviceType && !isJsonMode && (
          <p className="-mt-2 text-xs text-content-tertiary" data-testid="request-type-from-service">
            Type picked from the service endpoint.{' '}
            <button type="button" onClick={() => handleOpenMappings(subject, serviceType)} className="text-accent hover:underline">
              Save it as a subject mapping
            </button>{' '}
            to keep it everywhere.
          </p>
        )}

        <div>
          <TemplateJsonEditor
            title="Payload"
            value={draft.payload}
            onChange={(payload) => updateDraft({ payload })}
            error={payload.error}
            placeholder={messageType ? '{"field": "value"}' : '{"field": "value"} or plain text — may be empty'}
            onUseExample={subjectType ? handleUseExample : undefined}
            exampleLoading={exampleLoading}
            exampleDisabled={protoLoading}
            sizeBytes={payloadBytes}
            schema={completionSchema}
            onSubmit={send}
          />
          <PayloadNote note={payload.note} />
        </div>

        <HeadersEditor
          headers={draft.headers}
          onAdd={() => setHeaders([...draft.headers, { key: '', value: '' }])}
          onRemove={(index) => setHeaders(draft.headers.filter((_, i) => i !== index))}
          onUpdate={(index, field, value) =>
            setHeaders(draft.headers.map((h, i) => (i === index ? { ...h, [field]: value } : h)))
          }
          knownHeaders={NO_KNOWN_HEADERS}
        />

        <div className="sticky bottom-0 z-10 -mx-4 border-t border-border bg-surface-primary px-4 py-3">
          <PublishActionBar
            validationState="none"
            canPublish={canSend}
            disabledReason={disabledReason}
            isPublishing={pending}
            onPublish={send}
            submitLabel="Send Request"
            pendingLabel="Waiting for reply…"
            shortcutVerb="send"
          >
            {pending ? (
              <Button size="sm" variant="secondary" onClick={() => cancelRequest(connectionId)}>
                Cancel
              </Button>
            ) : (
              canSend &&
              !messageType && (
                <CopyButton
                  variant="button"
                  size="sm"
                  label="Copy as nats CLI"
                  value={() => requestCliCommand(resolveDraft())}
                />
              )
            )}
          </PublishActionBar>
        </div>
      </section>

      <section
        ref={replySectionRef}
        aria-label="Reply"
        className="min-h-[24rem] flex flex-col border-t border-border xl:border-t-0 xl:min-h-0 xl:overflow-hidden"
      >
        <ReplyPanel
          pending={shown?.status === 'pending'}
          request={shown?.variables}
          reply={shown?.data}
          error={shown?.error ?? null}
          decodeAs={decodeAs}
          onDecodeAsChange={(typeId) =>
            updateDraft({ replyTypes: { ...draft.replyTypes, [repliedSubject]: typeId } })
          }
          actions={
            history.length > 1 && (
              <Button
                size="sm"
                variant={historyOpen ? 'secondary' : 'ghost'}
                onClick={() => setHistoryOpen((open) => !open)}
                aria-expanded={historyOpen}
              >
                History · {history.length}
              </Button>
            )
          }
        >
          {historyOpen && history.length > 1 && (
            <RequestHistory entries={history} shownId={shownEntry?.id} onShow={setPickedId} onReuse={handleReuse} />
          )}
          {shownEntry && shownEntry !== history[0] && (
            <p className="flex flex-wrap items-center gap-x-2 border-b border-border bg-accent-light px-4 py-2 text-xs text-accent-text" data-testid="reply-from-history">
              An earlier reply, sent at {formatTime(shownEntry.state.submittedAt)}.
              <button type="button" className="font-medium underline" onClick={() => setPickedId(null)}>
                Show the latest
              </button>
            </p>
          )}
        </ReplyPanel>
      </section>
    </PageFrame>
  )
}
