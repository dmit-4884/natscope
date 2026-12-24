import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { decodeMessage } from '@/api/decode'
import type { DecodeNotes } from '@/types/decode'
import { getAccessDenial, getErrorMessage } from '@/api/errors'
import type { RequestMessageRequest, RequestReply } from '@/contexts/messages'
import { useMessageTypes } from '@/contexts/proto'
import { Alert, Badge, EmptyState, SearchableSelect, Spinner, SwitchHorizontalIcon } from '@/components/ui'
import { decodeBase64ToBytes, decodeBase64ToUtf8 } from '@/utils/base64'
import { ExactNumber, parseJson } from '@/utils/json'
import { readableHeaders } from '@/utils/messageHeaders'
import { AccessDeniedNotice } from '../common/access/AccessDeniedNotice'
import { DecodeNotices } from '../messages/DecodeNotices'
import PayloadViewer from '../messages/PayloadViewer'
import { replyMeta, serviceErrorOf } from './requestOutcome'
import { formatTimeout, requestFailureKind } from './requestUtils'

const NO_DECODING = ''

interface ReplyPanelProps {
  pending: boolean
  request: RequestMessageRequest | undefined
  reply: RequestReply | undefined
  error: unknown
  decodeAs: string
  onDecodeAsChange: (typeId: string) => void
  /** Controls beside the title, such as the history toggle. */
  actions?: ReactNode
  /** Rendered between the header and the reply. */
  children?: ReactNode
}

interface DecodedReply {
  reply: RequestReply
  typeId: string
  data?: unknown
  error?: string
  notes?: DecodeNotes
}

function jsonBody(reply: RequestReply): unknown {
  try {
    const value = parseJson(decodeBase64ToUtf8(reply.data_base64))
    return typeof value === 'object' && value !== null && !(value instanceof ExactNumber) ? value : undefined
  } catch {
    return undefined
  }
}

function RequestFailure({ error, request }: { error: unknown; request: RequestMessageRequest | undefined }) {
  const subject = request?.subject ?? ''
  const denial = getAccessDenial(error)
  if (denial) return <AccessDeniedNotice check={denial} />
  switch (requestFailureKind(error)) {
    case 'no-responders':
      return (
        <Alert variant="warning" title="No responders" data-testid="reply-no-responders">
          Nothing is subscribed to <code>{subject}</code>. NATS answered right away instead of waiting for the timeout — check the
          subject or start the service.
        </Alert>
      )
    case 'timeout':
      return (
        <Alert
          variant="warning"
          title={`No reply within ${formatTimeout(request?.timeout_ms ?? 0)}`}
          data-testid="reply-timeout"
        >
          A responder may be subscribed to <code>{subject}</code> but did not answer in time. Raise the timeout or check the service.
        </Alert>
      )
    case 'disconnected':
      return (
        <Alert variant="error" title="The connection to NATS was lost" data-testid="reply-disconnected">
          A reply to <code>{subject}</code> has nowhere to arrive any more. A responder may have handled the request all the same, so
          check before you send it again.
        </Alert>
      )
    case 'canceled':
      return (
        <Alert variant="info" title="Request canceled" data-testid="reply-canceled">
          You stopped waiting for a reply on <code>{subject}</code>. The request was already sent, so a responder may still handle it.
        </Alert>
      )
    default:
      return (
        <Alert variant="error" title="Request failed" data-testid="reply-error">
          {getErrorMessage(error)}
        </Alert>
      )
  }
}

export function ReplyPanel({ pending, request, reply, error, decodeAs, onDecodeAsChange, actions, children }: ReplyPanelProps) {
  const { messages } = useMessageTypes()
  const [decoded, setDecoded] = useState<DecodedReply | null>(null)

  const typeOptions = useMemo(
    () => [
      { value: NO_DECODING, label: 'No decoding' },
      ...[...messages]
        .sort((a, b) => a.fullName.localeCompare(b.fullName))
        .map((m) => ({ value: m.id, label: m.fullName })),
    ],
    [messages],
  )
  const decodeType = messages.find((m) => m.id === decodeAs)

  useEffect(() => {
    if (!reply || !decodeType) return
    let cancelled = false
    const typeId = decodeType.id
    decodeMessage({ data_base64: reply.data_base64, message_type: decodeType.fullName, source_id: decodeType.sourceId })
      .then((result) => {
        if (cancelled) return
        setDecoded({ reply, typeId, data: result.decoded, error: result.decode_error, notes: result.decode_notes })
      })
      .catch((err: unknown) => {
        if (!cancelled) setDecoded({ reply, typeId, error: getErrorMessage(err) })
      })
    return () => {
      cancelled = true
    }
  }, [reply, decodeType])

  const jsonData = useMemo(() => (reply ? jsonBody(reply) : undefined), [reply])
  const current = decoded && decoded.reply === reply && decoded.typeId === decodeType?.id ? decoded : null
  const isDecoding = !!reply && !!decodeType && !current
  const undecodable = !!current?.error && current.data === undefined
  const showDecoded = !!decodeType && !undecodable
  const serviceError = serviceErrorOf(reply?.headers)

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="min-h-[52px] px-4 py-2 border-b border-border flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2 min-w-0">
          <h3 className="text-sm font-semibold text-content-primary">Reply</h3>
          {reply && !pending && (
            <>
              <Badge variant={serviceError ? 'error' : reply.is_receipt ? 'warning' : 'success'} size="sm">
                {serviceError ? 'Service error' : reply.is_receipt ? 'Stored, not answered' : 'Received'}
              </Badge>
              <span className="whitespace-nowrap text-xs text-content-tertiary tabular-nums" data-testid="reply-meta">
                {replyMeta(reply)}
              </span>
            </>
          )}
        </div>
        {actions}
        {messages.length > 0 && (
          <div className="flex w-full items-center gap-2 sm:w-auto">
            <label htmlFor="decode-reply-as" className="text-xs text-content-tertiary whitespace-nowrap">
              Decode as
            </label>
            <div className="min-w-0 flex-1 sm:w-64 sm:flex-none">
              <SearchableSelect
                id="decode-reply-as"
                options={typeOptions}
                value={decodeType ? decodeType.id : NO_DECODING}
                onChange={onDecodeAsChange}
                searchPlaceholder="Search proto types…"
              />
            </div>
          </div>
        )}
      </div>

      {children}

      <div className="flex-1 min-h-0 flex flex-col" aria-live="polite" aria-busy={pending}>
        {pending ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-2 text-sm text-content-tertiary" data-testid="reply-pending">
            <Spinner />
            <p>
              Waiting for a reply on <code>{request?.subject}</code>…
            </p>
            {request?.timeout_ms !== undefined && (
              <p className="text-xs text-content-muted">Gives up after {formatTimeout(request.timeout_ms)}</p>
            )}
          </div>
        ) : error ? (
          <div className="p-4">
            <RequestFailure error={error} request={request} />
          </div>
        ) : reply ? (
          <div className="flex-1 min-h-0 flex flex-col" data-testid="reply-success">
            <div className="px-4 pt-3 space-y-3">
              <p className="text-xs text-content-tertiary truncate" title={reply.subject}>
                Delivered on <code>{reply.subject}</code>
              </p>
              {reply.stored_in && (
                <Alert
                  variant={reply.is_receipt ? 'warning' : 'info'}
                  title={reply.is_receipt ? 'No service answered' : undefined}
                  data-testid="reply-stored"
                >
                  {reply.is_receipt
                    ? `Stream ${reply.stored_in} collects this subject and stored the request. Below is the receipt of the stream; nothing else came in ${formatTimeout(request?.timeout_ms ?? 0)}.`
                    : `Stream ${reply.stored_in} collects this subject and stored the request too. The reply below is from the service.`}
                </Alert>
              )}
              {serviceError && (
                <Alert
                  variant="error"
                  title={serviceError.code ? `Service error ${serviceError.code}` : 'Service error'}
                  data-testid="reply-service-error"
                >
                  {serviceError.message}
                </Alert>
              )}
              {undecodable && (
                <Alert variant="warning" title="Could not decode the reply">
                  {current.error}
                </Alert>
              )}
              {current && !undecodable && (
                <DecodeNotices
                  notes={current.notes ?? null}
                  messageType={decodeType?.fullName ?? ''}
                  totalBytes={decodeBase64ToBytes(reply.data_base64).length}
                  error={current.error}
                />
              )}
            </div>
            <div className="flex-1 min-h-0">
              <PayloadViewer
                rawData={reply.data_base64}
                decodedData={current?.data ?? undefined}
                jsonData={jsonData ?? undefined}
                headers={reply.headers && readableHeaders(reply.headers)}
                isDecoding={isDecoding}
                defaultMode={showDecoded ? 'decoded' : jsonData ? 'json' : 'raw'}
              />
            </div>
          </div>
        ) : (
          <EmptyState
            icon={<SwitchHorizontalIcon className="w-12 h-12" />}
            title="No reply yet"
            description="Send a request to see the first reply here. The request goes to every subscriber of the subject; the fastest answer wins."
          />
        )}
      </div>
    </div>
  )
}
