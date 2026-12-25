import { useState } from 'react'
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { QueryClientProvider } from '@tanstack/react-query'
import { createTestQueryClient, render, screen, fireEvent, act, waitFor } from '@/test/utils'
import { streamKeys } from '@/contexts/streams'
import { encodeBytesToBase64 } from '@/utils/base64'
import type { DecodeIssue, DecodeNotes } from '@/types/decode'
import type { StreamPage } from '@/api/messages'
import type { Message } from '@/types/nats'
import { EMPTY_PUBLISH_OPTIONS, type MessageDraft } from '@/stores/drafts/publishDraft'
import PublishContent from './PublishContent'
import type { HeaderEntry } from './publish/HeadersEditor'
import type { OptionAvailability } from './publish/publishOptions'

interface TemplateLoadValues {
  name: string
  subject: string
  messageType: string
  data: string
  headers: Record<string, string>
  wildcards: string[]
}

const hoisted = vi.hoisted(() => ({
  template: {
    name: 'Order created',
    subject: 'orders.created',
    messageType: '',
    data: '{"id":1}',
    headers: {} as Record<string, string>,
    wildcards: [] as string[],
  } as TemplateLoadValues,
  lookup: { state: 'ready' as 'ready' | 'loading' | 'failed', retry: vi.fn() },
}))

vi.mock('@/utils/toast', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}))

vi.mock('@/api/publish', () => ({
  publishMessage: vi.fn().mockResolvedValue({ stream: 'ORDERS', sequence: 1 }),
  validateJSON: vi.fn().mockResolvedValue({ valid: true }),
}))

vi.mock('@/api/proto', () => ({
  getProtoMessageExample: vi.fn().mockResolvedValue({ example: {} }),
}))

vi.mock('@/api/messages', () => ({
  getMessages: vi.fn().mockResolvedValue({ messages: [] }),
}))

vi.mock('@/contexts/mappings', () => ({
  mappingKeys: { all: ['mappings'] },
  useSubjectMapping: (subject: string | null) => {
    const lookup = {
      lookup: hoisted.lookup.state,
      lookupError: hoisted.lookup.state === 'failed' ? new Error('backend is down') : null,
      retryLookup: hoisted.lookup.retry,
    }
    return hoisted.lookup.state === 'ready' && subject === 'orders.eu.shipped'
      ? { messageType: 'shop.Shipped', sourceId: 'src-1', ...lookup }
      : { messageType: null, sourceId: null, ...lookup }
  },
}))

vi.mock('@/contexts/proto', () => ({
  useTypeDescription: () => ({ data: undefined, isLoading: false }),
}))

vi.mock('./publish/TemplateMenu', () => ({
  TemplateMenu: ({ onLoad }: { onLoad: (values: TemplateLoadValues) => void }) => (
    <button type="button" data-testid="load-template" onClick={() => onLoad(hoisted.template)}>
      Load template
    </button>
  ),
}))

vi.mock('@/components/common/editor/JsonCodeMirror', () => ({
  default: ({ value, onChange }: { value: string; onChange: (next: string) => void }) => (
    <textarea data-testid="json-editor" value={value} onChange={(e) => onChange(e.target.value)} />
  ),
}))

function Harness({
  initialPattern = 'orders.created',
  initialJson = '{}',
  initialHeaders = [],
  jetStreamOptions,
  ...rest
}: {
  initialPattern?: string
  initialJson?: string
  initialHeaders?: HeaderEntry[]
  jetStreamOptions?: OptionAvailability
  connectionName?: string
  streamGone?: 'deleted' | 'missing'
  subjects?: string[]
  withoutAck?: boolean
  onOpenMappings?: (subject: string, type?: { messageType: string }) => void
}) {
  const [subjectPattern, setSubjectPattern] = useState(initialPattern)
  const [draft, setDraft] = useState<MessageDraft>({
    wildcards: [], messageJson: initialJson, headers: initialHeaders, encoding: 'auto', options: EMPTY_PUBLISH_OPTIONS,
  })

  return (
    <PublishContent
      subjects={['orders.created', 'orders.*.shipped']}
      connectionId="conn-1"
      streamName="ORDERS"
      subjectPattern={subjectPattern}
      onSubjectPatternChange={setSubjectPattern}
      draft={draft}
      onDraftChange={(change) => setDraft((previous) => ({ ...previous, ...change }))}
      jetStreamOptions={jetStreamOptions}
      {...rest}
    />
  )
}

const payloadNote = () => screen.queryByTestId('payload-note')

const publishButton = () => screen.getByRole('button', { name: /publish message/i })

function openJetStreamOptions() {
  fireEvent.click(screen.getByRole('button', { name: /JetStream options/ }))
}

async function renderPublish(props: Partial<Parameters<typeof Harness>[0]> = {}) {
  render(<Harness {...props} />)
  return screen.findByTestId('json-editor')
}

describe('PublishContent template loading', () => {
  beforeEach(() => {
    hoisted.template = {
      name: 'Order created',
      subject: 'orders.created',
      messageType: '',
      data: '{"id":1}',
      headers: {},
      wildcards: [],
    }
  })

  it('checks the payload again when a template replaces it', async () => {
    const editor = await renderPublish({ initialJson: '{}' })

    fireEvent.change(editor, { target: { value: '{ broken' } })
    expect(payloadNote()).toHaveTextContent(/^Not valid JSON/)

    fireEvent.click(screen.getByTestId('load-template'))

    expect(screen.getByTestId('json-editor')).toHaveValue('{"id":1}')
    expect(payloadNote()).toBeNull()
  })

  it('says that the payload of a template is not JSON, exactly as typing would', async () => {
    await renderPublish({ initialJson: '{"ok":true}' })

    hoisted.template = { ...hoisted.template, data: 'plain words' }
    fireEvent.click(screen.getByTestId('load-template'))

    expect(payloadNote()).toHaveTextContent('sent as plain text')
    expect(publishButton()).toBeEnabled()
  })

  it('recomputes the payload size chip from the loaded template', async () => {
    await renderPublish({ initialJson: '{}' })

    hoisted.template = { ...hoisted.template, data: '{"id":1,"name":"abc"}' }
    fireEvent.click(screen.getByTestId('load-template'))

    expect(screen.getByTestId('payload-size')).toHaveTextContent('21 B')
  })

  it('validates a template that changes the subject pattern', async () => {
    const editor = await renderPublish({ initialJson: '{}' })

    fireEvent.change(editor, { target: { value: '{"a":1}' } })
    hoisted.template = {
      name: 'Shipped',
      subject: 'orders.*.shipped',
      messageType: '',
      data: '{ still broken',
      headers: {},
      wildcards: ['42'],
    }
    fireEvent.click(screen.getByTestId('load-template'))

    expect(payloadNote()).toHaveTextContent(/^Not valid JSON/)
  })

  it('explains why publishing is blocked when a template leaves wildcard slots empty', async () => {
    await renderPublish({ initialJson: '{}' })

    hoisted.template = {
      name: 'Shipped',
      subject: 'orders.*.shipped',
      messageType: '',
      data: '{"id":1}',
      headers: {},
      wildcards: [],
    }
    fireEvent.click(screen.getByTestId('load-template'))

    expect(publishButton()).toBeDisabled()
    expect(screen.getByTestId('publish-disabled-reason')).toHaveTextContent(/wildcard/i)
  })

  it('restores and revalidates the previous draft through the toast Undo action', async () => {
    const { toast } = await import('@/utils/toast')
    const editor = await renderPublish({ initialJson: '{}' })

    fireEvent.change(editor, { target: { value: '{ broken' } })
    fireEvent.click(screen.getByTestId('load-template'))
    expect(payloadNote()).toBeNull()

    const calls = vi.mocked(toast.success).mock.calls
    const undo = calls[calls.length - 1]?.[1]?.action?.onClick
    act(() => undo?.())

    expect(screen.getByTestId('json-editor')).toHaveValue('{ broken')
    expect(payloadNote()).toHaveTextContent(/^Not valid JSON/)
  })
})

describe('PublishContent payloads that are not JSON', () => {
  it.each(['plain text: 42', '  \n', ''])('publishes %j as typed', async (text) => {
    const { publishMessage } = await import('@/api/publish')
    const editor = await renderPublish({ initialJson: '{}' })

    fireEvent.change(editor, { target: { value: text } })
    fireEvent.click(publishButton())

    await waitFor(() => expect(publishMessage).toHaveBeenCalled())
    expect(vi.mocked(publishMessage).mock.lastCall?.[0].data).toBe(text)
  })

  it('takes the type mapped to the subject the wildcards make, not only to the pattern', async () => {
    const { publishMessage } = await import('@/api/publish')
    vi.mocked(publishMessage).mockClear()
    await renderPublish({ initialPattern: 'orders.*.shipped' })

    fireEvent.change(screen.getByPlaceholderText('*'), { target: { value: 'eu' } })
    fireEvent.click(publishButton())

    await waitFor(() => expect(publishMessage).toHaveBeenCalled())
    expect(vi.mocked(publishMessage).mock.lastCall?.[0]).toMatchObject({ subject: 'orders.eu.shipped', message_type: 'shop.Shipped', source_id: 'src-1' })
  })

  it('sends one message for a double click', async () => {
    const { publishMessage } = await import('@/api/publish')
    vi.mocked(publishMessage).mockClear()
    await renderPublish({ initialJson: '{}' })

    fireEvent.click(publishButton(), { detail: 1 })
    await act(async () => undefined)
    fireEvent.click(publishButton(), { detail: 2 })

    await waitFor(() => expect(publishMessage).toHaveBeenCalledTimes(1))
  })
})

describe('PublishContent header name validation', () => {
  it('blocks publishing when a header key is not a valid header name', async () => {
    await renderPublish({ initialHeaders: [{ key: 'Bad Key', value: 'v' }] })

    expect(publishButton()).toBeDisabled()
    expect(screen.getByTestId('publish-disabled-reason')).toHaveTextContent(/header name/i)
    expect(screen.getByTestId('header-invalid-name')).toBeInTheDocument()
  })

  it('allows publishing once the invalid header key is fixed', async () => {
    await renderPublish({ initialHeaders: [{ key: 'X-Ok', value: 'v' }] })

    expect(screen.queryByTestId('header-invalid-name')).toBeNull()
    expect(publishButton()).toBeEnabled()
  })
})

describe('PublishContent JetStream options', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('publishes a counter increment without a body', async () => {
    const { publishMessage } = await import('@/api/publish')
    await renderPublish({ initialJson: '{"ignored":true}' })

    openJetStreamOptions()
    fireEvent.change(screen.getByLabelText('Counter increment'), { target: { value: '3' } })
    fireEvent.click(publishButton())

    await waitFor(() => expect(publishMessage).toHaveBeenCalled())
    expect(vi.mocked(publishMessage).mock.calls[0][0]).toEqual(
      expect.objectContaining({ data: null, headers: { 'Nats-Incr': ['+3'] }, message_type: undefined }),
    )
  })

  it('says nothing about the payload of a counter increment, which carries no body', async () => {
    const editor = await renderPublish({ initialJson: '{}' })

    fireEvent.change(editor, { target: { value: '' } })
    expect(payloadNote()).toHaveTextContent('Empty payload')
    openJetStreamOptions()
    fireEvent.change(screen.getByLabelText('Counter increment'), { target: { value: '+1' } })

    expect(payloadNote()).toBeNull()
    expect(publishButton()).toBeEnabled()
  })

  it('blocks publishing on an invalid option and says why', async () => {
    await renderPublish({ initialJson: '{}' })

    openJetStreamOptions()
    fireEvent.change(screen.getByLabelText('Message TTL'), { target: { value: 'soon' } })

    expect(publishButton()).toBeDisabled()
    expect(screen.getByTestId('publish-disabled-reason')).toHaveTextContent('Message TTL: Use a duration like 30s')
  })

  it('adds the ttl header to a regular publish', async () => {
    const { publishMessage } = await import('@/api/publish')
    await renderPublish({ initialJson: '{"a":1}', initialHeaders: [{ key: 'X-Trace', value: 't' }] })

    openJetStreamOptions()
    fireEvent.change(screen.getByLabelText('Message TTL'), { target: { value: '5m' } })
    fireEvent.click(publishButton())

    await waitFor(() => expect(publishMessage).toHaveBeenCalled())
    expect(vi.mocked(publishMessage).mock.calls[0][0]).toEqual(
      expect.objectContaining({ data: '{"a":1}', headers: { 'X-Trace': ['t'], 'Nats-TTL': ['5m'] } }),
    )
  })

  it('reports the counter total after an increment', async () => {
    const { publishMessage } = await import('@/api/publish')
    const { toast } = await import('@/utils/toast')
    vi.mocked(publishMessage).mockResolvedValueOnce({ stream: 'HITS', sequence: 3, counter_value: '12' })
    await renderPublish({ initialJson: '{}' })

    openJetStreamOptions()
    fireEvent.change(screen.getByLabelText('Counter increment'), { target: { value: '+1' } })
    await act(async () => {
      fireEvent.click(publishButton())
    })

    expect(toast.success).toHaveBeenCalledWith('Message published to HITS, sequence: 3 · counter is now 12')
  })

  it('says that a published message is missing from the history', async () => {
    const { publishMessage } = await import('@/api/publish')
    const { toast } = await import('@/utils/toast')
    vi.mocked(publishMessage).mockResolvedValueOnce({ stream: 'ORDERS', sequence: 3, history_error: 'no space left on the disk' })
    await renderPublish({ initialJson: '{}' })
    await act(async () => {
      fireEvent.click(publishButton())
    })

    expect(toast.success).toHaveBeenCalled()
    expect(toast.warning).toHaveBeenCalledWith('The message is published but missing from the publish history: no space left on the disk')
  })

  it('locks options the stream or server cannot take', async () => {
    render(<Harness jetStreamOptions={{ incrementUnavailable: 'Only counter streams accept increments' }} />)
    await screen.findByTestId('json-editor')

    openJetStreamOptions()
    expect(screen.getByLabelText('Counter increment')).toBeDisabled()
    expect(screen.getByText('Only counter streams accept increments')).toBeInTheDocument()
  })
})

describe('PublishContent increment loaded from history', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('republishes a hand-typed Nats-Incr header as a bodiless increment', async () => {
    const { publishMessage } = await import('@/api/publish')
    const editor = await renderPublish({ initialJson: '', initialHeaders: [{ key: 'Nats-Incr', value: '+5' }] })

    expect(editor).toHaveValue('')
    expect(publishButton()).toBeEnabled()
    fireEvent.click(publishButton())

    await waitFor(() => expect(publishMessage).toHaveBeenCalled())
    expect(vi.mocked(publishMessage).mock.calls[0][0]).toEqual(
      expect.objectContaining({ data: null, headers: { 'Nats-Incr': ['+5'] } }),
    )
  })

  it('does not treat a differently cased header as an increment', async () => {
    await renderPublish({ initialJson: '', initialHeaders: [{ key: 'nats-incr', value: '+5' }] })

    expect(payloadNote()).toHaveTextContent('Empty payload')
  })
})

describe('PublishContent destination', () => {
  beforeEach(() => void vi.clearAllMocks())

  const wildcard = () => screen.getByPlaceholderText('*')

  it('takes one token for a *, counted after the helpers are filled in', async () => {
    await renderPublish({ initialPattern: 'orders.*.shipped' })

    fireEvent.change(wildcard(), { target: { value: 'eu.west' } })
    expect(screen.getByTestId('wildcard-error')).toHaveTextContent('* takes one token, and eu.west has 2')
    expect(publishButton()).toBeDisabled()
    expect(screen.getByTestId('publish-disabled-reason')).toHaveTextContent('Fix the subject above')

    fireEvent.change(wildcard(), { target: { value: '{{timestamp}}' } })
    expect(screen.getByTestId('wildcard-error')).toHaveTextContent(/^\* takes one token/)

    fireEvent.change(wildcard(), { target: { value: '{{uuid}}' } })
    expect(screen.queryByTestId('wildcard-error')).toBeNull()
    expect(publishButton()).toBeEnabled()
  })

  it('refuses a subject outside the subjects of the stream', async () => {
    await renderPublish({ initialPattern: 'orders.>' })
    fireEvent.change(screen.getByPlaceholderText('>'), { target: { value: 'eu.west.created' } })

    expect(screen.getByTestId('subject-error')).toHaveTextContent('This stream does not take orders.eu.west.created')
    expect(publishButton()).toBeDisabled()

    fireEvent.change(screen.getByPlaceholderText('>'), { target: { value: 'eu.shipped' } })
    expect(publishButton()).toBeEnabled()
  })

  it('names the open stream as the expected one unless the user named another', async () => {
    const { publishMessage } = await import('@/api/publish')
    await renderPublish({ initialHeaders: [{ key: 'Nats-Expected-Stream', value: 'OTHER' }] })
    fireEvent.click(publishButton())
    await waitFor(() => expect(publishMessage).toHaveBeenCalled())
    expect(vi.mocked(publishMessage).mock.lastCall?.[0].headers).toEqual({ 'Nats-Expected-Stream': ['OTHER'] })
  })
})

describe('PublishContent subject mappings', () => {
  beforeEach(() => void vi.clearAllMocks())
  afterEach(() => {
    hoisted.lookup.state = 'ready'
  })

  it('waits for the mappings', async () => {
    hoisted.lookup.state = 'loading'
    await renderPublish()
    expect(publishButton()).toBeDisabled()
    expect(screen.getByTestId('publish-disabled-reason')).toHaveTextContent('Loading the subject mappings')
  })

  it('offers a retry when the mappings fail, and sends as typed only when the user says so', async () => {
    const { publishMessage } = await import('@/api/publish')
    hoisted.lookup.state = 'failed'
    await renderPublish()
    expect(screen.getByTestId('mapping-lookup-failed')).toHaveTextContent('backend is down')
    expect(publishButton()).toBeDisabled()

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(hoisted.lookup.retry).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: 'Send as typed' }))
    expect(screen.queryByTestId('mapping-lookup-failed')).toBeNull()
    fireEvent.click(publishButton())
    await waitFor(() => expect(publishMessage).toHaveBeenCalled())
    expect(vi.mocked(publishMessage).mock.lastCall?.[0].message_type).toBeUndefined()
  })

  it('stops when Protobuf is pinned and the subject has no type', async () => {
    await renderPublish({ initialPattern: 'orders.*.shipped' })
    fireEvent.change(screen.getByPlaceholderText('*'), { target: { value: 'eu' } })
    fireEvent.click(screen.getByRole('button', { name: 'Protobuf' }))
    expect(publishButton()).toBeEnabled()

    fireEvent.change(screen.getByPlaceholderText('*'), { target: { value: 'us' } })
    expect(publishButton()).toBeDisabled()
    expect(screen.getByTestId('publish-disabled-reason')).toHaveTextContent('No Protobuf type is mapped to this subject')

    fireEvent.click(screen.getByRole('button', { name: 'JSON' }))
    expect(publishButton()).toBeEnabled()
  })
})

describe('PublishContent prefill from the last message', () => {
  beforeEach(() => void vi.clearAllMocks())

  const last = (patch: Partial<Message>): StreamPage => ({
    messages: [
      {
        sequence: 7,
        subject: 'orders.created',
        timestamp: 0,
        data_base64: encodeBytesToBase64(new TextEncoder().encode('{"id":1}')),
        data_size: 8,
        content_type: 'json',
        ...patch,
      },
    ],
    has_more: false,
    next_seq: 0,
    stream_first_seq: 1,
    stream_deleted: 0,
  })
  const partial = (issues: DecodeIssue[]): DecodeNotes => ({ status: 'partial', validBytes: 3, issues, issueCount: issues.length })
  const unknown: DecodeIssue = { kind: 'unknown_field', path: '', number: 9, wireType: 'varint', size: 2, detail: '' }

  async function prefill(response: ReturnType<typeof last>) {
    const { getMessages } = await import('@/api/messages')
    vi.mocked(getMessages).mockResolvedValueOnce(response)
    await act(async () => {
      fireEvent.click(screen.getByTestId('prefill-from-last'))
    })
  }

  const sent = async () => {
    const { publishMessage } = await import('@/api/publish')
    await act(async () => {
      fireEvent.click(publishButton())
    })
    return vi.mocked(publishMessage).mock.lastCall![0]
  }

  it.each([
    ['binary bytes', { data_base64: btoa('\xff\xfe'), content_type: 'binary' as const }, /2 B of binary data without a text form/],
    ['a partly decoded message', { decoded: { id: 1 }, decode_notes: partial([]) }, /An edited one lacks a part: only its first 3 B decoded/],
    ['a message with unknown fields', { decoded: { id: 1 }, decode_notes: partial([unknown, unknown]) }, /lacks a part: it holds 2 fields the schema does not know/],
    ['a detected type', { decoded: { id: 1 }, decoded_auto: true }, /its Protobuf type was detected/],
  ])('sends the stored bytes of %s and says what an edit would lose', async (_name, patch, text) => {
    await renderPublish({ initialJson: '{"mine":true}' })
    await prefill(last(patch))
    expect(screen.getByTestId('original-payload')).toHaveTextContent(text)
    expect((await sent()).raw_base64).toBe(last(patch).messages[0].data_base64)
  })

  it('builds the payload anew once it is edited, says so, and brings the stored one back', async () => {
    const editor = await renderPublish()
    await prefill(last({ decoded: { id: 1 }, decode_notes: partial([unknown]) }))
    fireEvent.change(editor, { target: { value: '{"id":2}' } })
    expect(screen.getByTestId('original-payload')).toHaveTextContent('lacks a part of the stored one: it holds 1 field the schema does not know')
    expect((await sent()).raw_base64).toBeUndefined()

    fireEvent.click(screen.getByRole('button', { name: 'Restore the stored payload' }))
    expect(editor).toHaveValue('{\n  "id": 1\n}')
    expect((await sent()).raw_base64).toBe(btoa('{"id":1}'))
  })

  it('leaves the braces of a stored message alone until the user asks to fill them in', async () => {
    const text = '{"greeting":"Hello {{uuid}}"}'
    const editor = await renderPublish()
    await prefill(last({ data_base64: btoa(text) }))
    expect(screen.getByTestId('original-literal')).toHaveTextContent('{{uuid}} came with the message')
    expect(await sent()).toMatchObject({ raw_base64: btoa(text), data: text })

    fireEvent.change(editor, { target: { value: '{"greeting":"Bye {{uuid}}","at":"{{date}}"}' } })
    expect((await sent()).data).toMatch(/^\{"greeting":"Bye \{\{uuid}}","at":"\d{4}-\d\d-\d\d"}$/)

    fireEvent.click(screen.getByRole('button', { name: 'Fill in the placeholders' }))
    expect((await sent()).data).toMatch(/^\{"greeting":"Bye [0-9a-f-]{36}",/)
  })

  it('leaves a draft alone that changed while the message loaded', async () => {
    const { getMessages } = await import('@/api/messages')
    const { toast } = await import('@/utils/toast')
    let answer: (response: ReturnType<typeof last>) => void = () => undefined
    vi.mocked(getMessages).mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    const editor = await renderPublish()
    fireEvent.click(screen.getByTestId('prefill-from-last'))

    fireEvent.click(screen.getByTestId('load-template'))
    fireEvent.change(editor, { target: { value: '{"typed":"later"}' } })
    await act(async () => answer(last({})))

    expect(editor).toHaveValue('{"typed":"later"}')
    expect(toast.info).toHaveBeenCalledWith('The draft changed, so message #7 was not loaded')
  })
})

describe('PublishContent of a message that cannot go out', () => {
  it('keeps the message of a deleted stream on screen', async () => {
    const editor = await renderPublish({ initialJson: '{"typed":1}', streamGone: 'deleted' })

    expect(screen.getByTestId('publish-stream-gone')).toHaveTextContent('Your message stays here')
    expect(editor).toHaveValue('{"typed":1}')
    expect(publishButton()).toBeDisabled()
  })

  it('does not call a stream deleted that this server never had', async () => {
    await renderPublish({ initialJson: '{"typed":1}', streamGone: 'missing' })

    expect(screen.getByTestId('publish-stream-gone')).toHaveTextContent(/not found.*different server/)
    expect(screen.getByTestId('publish-stream-gone')).not.toHaveTextContent('was deleted')
    expect(publishButton()).toBeDisabled()
  })

  it('says why the stream takes nothing of the pattern before its wildcards are filled', async () => {
    const editor = await renderPublish({ initialPattern: 'dr.*', initialJson: '{"typed":1}' })

    expect(screen.getByTestId('subject-error')).toHaveTextContent('This stream does not take dr.*. It takes orders.created, orders.*.shipped')
    expect(editor).toHaveValue('{"typed":1}')
    expect(publishButton()).toBeDisabled()
  })
})

describe('PublishContent after a publish', () => {
  beforeEach(() => void vi.clearAllMocks())

  it.each([
    ['success' as const, () => Promise.resolve({ stream: 'ORDERS', sequence: 7 }), 'Message published to ORDERS on prod, sequence: 7'],
    ['error' as const, () => Promise.reject(new Error('timeout')), 'Failed to publish to ORDERS on prod: timeout'],
  ])('names the connection in a %s that comes after the user left', async (kind, answer, message) => {
    const { publishMessage } = await import('@/api/publish')
    const { toast } = await import('@/utils/toast')
    let respond: () => void = () => {}
    vi.mocked(publishMessage).mockImplementationOnce(() => new Promise<void>((resolve) => (respond = resolve)).then(answer))
    const { unmount } = render(<Harness connectionName="prod" />)
    await screen.findByTestId('json-editor')
    fireEvent.click(publishButton())
    await waitFor(() => expect(publishMessage).toHaveBeenCalled())

    unmount()
    respond()

    await waitFor(() => expect(toast[kind]).toHaveBeenCalledWith(message))
  })

  it.each([
    ['a success', () => Promise.resolve({ stream: 'ORDERS', sequence: 1 })],
    ['an error, which may hide a stored message', () => Promise.reject(new Error('timeout'))],
  ])('reads the messages of the stream again after %s', async (_name, answer) => {
    const { publishMessage } = await import('@/api/publish')
    vi.mocked(publishMessage).mockImplementationOnce(answer)
    const client = createTestQueryClient()
    const keys = [streamKeys.messages('conn-1', 'ORDERS'), streamKeys.detail('conn-1', 'ORDERS'), ['conn', 'conn-1', 'publishHistory']]
    for (const key of keys) client.setQueryData(key, {})
    render(<QueryClientProvider client={client}><Harness /></QueryClientProvider>)
    await screen.findByTestId('json-editor')

    fireEvent.click(publishButton())

    await waitFor(() => expect(keys.map((key) => client.getQueryState(key)?.isInvalidated)).toEqual([true, true, true]))
  })
})

describe('PublishContent sends what it shows', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })
  const sent = async () => {
    const { publishMessage } = await import('@/api/publish')
    await waitFor(() => expect(publishMessage).toHaveBeenCalled())
    return vi.mocked(publishMessage).mock.calls[0][0]
  }

  it('leaves the spaces and line breaks of the body alone', async () => {
    const body = '{\n  "x" : 1,\n  "x": 2\n}'
    await renderPublish({ initialJson: body })
    fireEvent.click(publishButton())
    expect(await sent()).toMatchObject({ data: body, stream: 'ORDERS', from_mapping: true, without_ack: false })
  })

  it('does not wait for the ack of a stream that sends none, and says so', async () => {
    const { toast } = await import('@/utils/toast')
    await renderPublish({ withoutAck: true })
    expect(screen.getByTestId('publish-without-ack')).toBeInTheDocument()
    fireEvent.click(publishButton())
    expect(await sent()).toMatchObject({ without_ack: true })
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(expect.stringContaining('NATS does not confirm it')))
  })

  it('takes a whole subject pasted into the wildcard apart', async () => {
    await renderPublish({ initialPattern: 'orders.>', subjects: ['orders.>'] })
    const input = screen.getByPlaceholderText('>')
    fireEvent.paste(input, { clipboardData: { getData: () => 'orders.eu.shipped' } })
    expect(screen.getByPlaceholderText('>')).toHaveValue('eu.shipped')

    fireEvent.change(input, { target: { value: 'orders.eu.shipped' } })
    expect(screen.getByTestId('subject-doubled')).toHaveTextContent('goes to orders.orders.eu.shipped')
  })

  it('wants a name for a header with a value', async () => {
    await renderPublish({ initialHeaders: [{ key: '', value: 'orphan' }] })
    expect(screen.getByTestId('header-invalid-name')).toHaveTextContent('Enter a name for this value.')
    expect(publishButton()).toBeDisabled()
  })

  it('keeps x-a and X-A apart, as NATS does', async () => {
    await renderPublish({ initialHeaders: [{ key: 'x-a', value: '1' }, { key: 'X-A', value: '2' }] })
    expect(screen.queryByTestId('header-repeated')).not.toBeInTheDocument()
    fireEvent.click(publishButton())
    expect((await sent()).headers).toEqual({ 'x-a': ['1'], 'X-A': ['2'] })
  })

  it('says that the type of a template is not used, and offers a mapping for it', async () => {
    const onOpenMappings = vi.fn()
    hoisted.template = { ...hoisted.template, messageType: 'shop.Order' }
    await renderPublish({ onOpenMappings })
    fireEvent.click(screen.getByTestId('load-template'))

    expect(screen.getByTestId('template-type-unused')).toHaveTextContent('written for shop.Order, and orders.created has no mapping')
    fireEvent.click(screen.getByRole('button', { name: 'Add a mapping' }))
    expect(onOpenMappings).toHaveBeenCalledWith('orders.created', expect.objectContaining({ messageType: 'shop.Order' }))
  })
})

describe('PublishContent encoding', () => {
  it('goes back to what the mapping says after a choice by hand', async () => {
    await renderPublish({ initialPattern: 'orders.*.shipped', initialJson: '{}' })
    fireEvent.change(screen.getByPlaceholderText('*'), { target: { value: 'eu' } })
    expect(screen.getByTestId('encoding-auto-chip')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'JSON' }))
    expect(screen.queryByTestId('encoding-auto-chip')).not.toBeInTheDocument()
    expect(screen.queryByTestId('encoded-as')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Use the mapping' }))
    expect(screen.getByTestId('encoding-auto-chip')).toBeInTheDocument()
    expect(screen.getByTestId('encoded-as')).toHaveTextContent('shop.Shipped')
  })
})
