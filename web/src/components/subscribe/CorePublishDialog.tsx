import { useMemo, useState } from 'react'
import { getAccessDenial, getErrorMessage } from '@/api/errors'
import { useActiveConnection } from '@/contexts/connection'
import { useSubjectMapping } from '@/contexts/mappings'
import { useCorePublish } from '@/contexts/messages'
import { useMessageTypes } from '@/contexts/proto'
import { useSubjectStream } from '@/contexts/streams'
import { MappingLookupNotice } from '@/components/common/MappingLookupNotice'
import TemplateJsonEditor from '@/components/common/TemplateJsonEditor'
import { Button, Input, Modal, SearchableSelect, SubmitButton } from '@/components/ui'
import ErrorAlert from '@/components/ui/ErrorAlert'
import { useSubmit } from '@/hooks/useSubmit'
import { jsonSyntaxError, processHelpers } from '@/utils/helpers'
import { headersOfRows } from '@/utils/messageHeaders'
import type { MessageDraft } from '@/stores/drafts/publishDraft'
import { onSubmitShortcut } from '@/hooks/submitShortcut'
import { toast } from '@/utils/toast'
import { AccessDeniedNotice } from '../common/access/AccessDeniedNotice'
import { guessReplyType } from '../request/requestUtils'
import { HeadersEditor, type HeaderEntry, type KnownHeaders } from '../streams/publish/HeadersEditor'
import { isValidHeaderName } from '../streams/publish/headerValidation'
import { checkPayload } from '../streams/publish/payloadCheck'
import { PayloadNote } from '../streams/publish/PayloadNote'
import { OriginalNotice } from '../streams/publish/OriginalNotice'
import { base64Size, storedPayload } from '../streams/publish/originalPayload'
import { publishSubjectError } from './subscribeUtils'

export interface CorePublishDraft extends Pick<MessageDraft, 'original' | 'literal' | 'leftOut'> {
  subject: string
  payload: string
  headers: HeaderEntry[]
  /** The type of the request a reply answers. */
  requestType?: string
  requestSourceId?: string
}

interface Props {
  connectionId: string
  mode: 'resend' | 'reply'
  initial: CorePublishDraft
  onClose: () => void
}

const NO_KNOWN_HEADERS: KnownHeaders = {}
const SUBJECT_INPUT_ID = 'core-publish-subject'
const AS_TYPED = ''

function storedText(streamName: string | undefined, unknown: boolean): string {
  if (streamName) return `Published over core NATS: subscribers get it now, and the stream ${streamName} stores it, as this subject is one of its own.`
  if (unknown) return 'Published over core NATS: subscribers get it now. A stream that takes this subject stores it too.'
  return 'Published over core NATS: subscribers get it now, and no stream stores it.'
}

export function CorePublishDialog({ connectionId, mode, initial, onClose }: Props) {
  const [subject, setSubject] = useState(initial.subject)
  const [payload, setPayload] = useState(initial.payload)
  const [headers, setHeaders] = useState<HeaderEntry[]>(initial.headers)
  const [stored, setStored] = useState<Pick<MessageDraft, 'original' | 'literal' | 'leftOut'>>(initial)
  const { literal } = stored
  const draft = { ...stored, messageJson: payload, headers }
  const asStored = storedPayload(draft)
  const publish = useCorePublish()
  const { connection } = useActiveConnection()
  const denial = getAccessDenial(publish.error)
  const isReply = mode === 'reply'

  const trimmed = subject.trim()
  const subjectError = publishSubjectError(subject)
  const [asTyped, setAsTyped] = useState(false)
  const mapping = useSubjectMapping(subjectError || asTyped || isReply ? null : trimmed)
  // An inbox has a new name for every request, so no mapping can name its type: the user picks it.
  const { messages: types } = useMessageTypes()
  const [pickedId, setPickedId] = useState<string | null>(null)
  const replyTypeId = pickedId ?? guessReplyType(initial.requestType, initial.requestSourceId, types)
  const replyType = isReply ? types.find((type) => type.id === replyTypeId) : undefined
  const typeOptions = useMemo(
    () => [
      { value: AS_TYPED, label: 'Text, as typed' },
      ...[...types].sort((a, b) => a.fullName.localeCompare(b.fullName)).map((type) => ({ value: type.id, label: type.fullName })),
    ],
    [types],
  )
  const messageType = isReply ? replyType?.fullName : mapping.messageType
  const sourceId = isReply ? replyType?.sourceId : mapping.sourceId
  const stream = useSubjectStream(connectionId)(trimmed)
  const { error: payloadError, note: payloadNote } = 
    asStored === undefined ? checkPayload(payload, jsonSyntaxError(payload, literal), messageType ?? undefined) : { error: null, note: null }
  const hasInvalidHeaderName = headers.some((h) => h.key.trim().length > 0 && !isValidHeaderName(h.key.trim()))
  const payloadBytes = useMemo(() => (asStored === undefined ? new TextEncoder().encode(payload).length : base64Size(asStored)), [asStored, payload])
  const canSend = (asStored !== undefined || asTyped || isReply || mapping.lookup === 'ready') && !subjectError && !payloadError && !hasInvalidHeaderName && !publish.isPending

  const handleSend = async () => {
    if (!canSend) return
    const shared: Record<string, string> = {}
    try {
      await publish.mutateAsync({
        connection_id: connectionId,
        subject: processHelpers(trimmed, shared, literal),
        data: processHelpers(payload, shared, literal),
        raw_base64: asStored,
        headers: headersOfRows(headers.map(({ key, value }) => ({ key, value: processHelpers(value, shared, literal) }))),
        message_type: messageType ?? undefined,
        source_id: messageType ? (sourceId ?? undefined) : undefined,
        schema_fingerprint: messageType && !isReply ? mapping.pinnedFingerprint : undefined,
        framing: messageType && !isReply ? mapping.framing : undefined,
      })
      toast.success(`${isReply ? 'Reply sent' : `Published to ${trimmed}`}${connection ? ` on ${connection.name}` : ''}`)
      onClose()
    } catch {
      /* shown in the dialog */
    }
  }
  const { submit: send } = useSubmit(handleSend)

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={isReply ? 'Reply to request' : 'Resend message'}
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <SubmitButton disabled={!canSend && !publish.isPending} loading={publish.isPending} onSubmit={send}>
            {isReply ? 'Send reply' : 'Send'}
          </SubmitButton>
        </>
      }
    >
      <div
        className="px-6 py-4 space-y-4 overflow-y-auto"
        onKeyDown={onSubmitShortcut(send)}
      >
        <div>
          <label htmlFor={SUBJECT_INPUT_ID} className="block text-sm font-medium text-gray-700 mb-1">
            {isReply ? 'Reply subject' : 'Subject'}
          </label>
          <Input
            id={SUBJECT_INPUT_ID}
            mono
            value={subject}
            readOnly={isReply}
            onChange={(e) => setSubject(e.target.value)}
            error={!!subjectError && !isReply}
            errorMessage={isReply ? undefined : (subjectError ?? undefined)}
          />
          <p className="mt-1 text-xs text-content-tertiary">
            {isReply
              ? 'The requester waits on this inbox only until its timeout, so send the reply soon.'
              : storedText(stream?.name, stream === undefined)}
          </p>
        </div>

        <OriginalNotice
          draft={draft}
          onChange={({ messageJson, ...change }) => {
            if (messageJson !== undefined) setPayload(messageJson)
            if ('literal' in change) setStored({ ...stored, ...change })
          }}
        />

        {isReply && types.length > 0 && (
          <div>
            <span className="mb-1 block text-sm font-medium text-gray-700" aria-hidden="true">
              Encode as
            </span>
            <SearchableSelect
              label="Encode the reply as"
              options={typeOptions}
              value={replyType?.id ?? AS_TYPED}
              onChange={setPickedId}
              searchPlaceholder="Search proto types…"
            />
          </div>
        )}

        <div>
          <TemplateJsonEditor
            title="Payload"
            value={payload}
            onChange={setPayload}
            error={payloadError}
            placeholder={messageType ? '{"field": "value"}' : '{"field": "value"} or plain text — may be empty'}
            sizeBytes={payloadBytes}
            height="12rem"
            onSubmit={send}
          />
          <PayloadNote note={payloadNote} />
          {asStored === undefined && !asTyped && !isReply && mapping.lookup === 'failed' && (
            <MappingLookupNotice error={mapping.lookupError} onRetry={() => void mapping.retryLookup()} onSendRaw={() => setAsTyped(true)} />
          )}
          {messageType && asStored === undefined && (
            <p className="mt-1 text-xs text-content-tertiary">
              Encoded as Protobuf <code>{messageType}</code>{!isReply && ' through the subject mapping'}.
            </p>
          )}
        </div>

        <HeadersEditor
          headers={headers}
          onAdd={() => setHeaders([...headers, { key: '', value: '' }])}
          onRemove={(index) => setHeaders(headers.filter((_, i) => i !== index))}
          onUpdate={(index, field, value) => setHeaders(headers.map((h, i) => (i === index ? { ...h, [field]: value } : h)))}
          knownHeaders={NO_KNOWN_HEADERS}
        />

        {publish.error &&
          (denial ? <AccessDeniedNotice check={denial} /> : <ErrorAlert message={getErrorMessage(publish.error)} />)}
      </div>
    </Modal>
  )
}
