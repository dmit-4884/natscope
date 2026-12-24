import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { ReactElement } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { render as renderWithClient, screen, fireEvent, waitFor } from '@/test/utils'
import { AccessDeniedError } from '@/shared/domain/access'
import { CorePublishDialog } from './CorePublishDialog'

const publishCoreMessage = vi.hoisted(() => vi.fn())
const hoisted = vi.hoisted(() => ({ lookup: 'ready' }))

vi.mock('@/api/publish', () => ({ publishCoreMessage }))

vi.mock('@/utils/toast', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}))

vi.mock('@/contexts/mappings', () => ({
  useSubjectMapping: () => ({ messageType: null, sourceId: null, lookup: hoisted.lookup, lookupError: null, retryLookup: vi.fn() }),
}))

const stream = vi.hoisted(() => ({ of: (_: string): { name: string } | null | undefined => null }))
vi.mock('@/contexts/streams', () => ({ useSubjectStream: () => stream.of }))

vi.mock('@/contexts/proto', () => ({
  useMessageTypes: () => ({
    messages: [
      { id: 'src:billing.GetInvoiceRequest', fullName: 'billing.GetInvoiceRequest', sourceId: 'src' },
      { id: 'src:billing.GetInvoiceResponse', fullName: 'billing.GetInvoiceResponse', sourceId: 'src' },
    ],
  }),
}))

vi.mock('@/components/common/TemplateJsonEditor', () => ({
  default: ({ value, onChange, title, onSubmit }: { value: string; onChange: (v: string) => void; title?: string; onSubmit?: () => void }) => (
    <textarea
      aria-label={title}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => {
        if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && onSubmit) {
          e.preventDefault()
          onSubmit()
        }
      }}
    />
  ),
}))

const render = (ui: ReactElement) => renderWithClient(<MemoryRouter>{ui}</MemoryRouter>)

describe('CorePublishDialog', () => {
  beforeEach(() => {
    publishCoreMessage.mockReset()
  })

  it('resends the message over core NATS with its headers', async () => {
    publishCoreMessage.mockResolvedValue(undefined)
    const onClose = vi.fn()
    render(
      <CorePublishDialog
        connectionId="conn-1"
        mode="resend"
        initial={{ subject: 'orders.new', payload: '{"id":1}', headers: [{ key: 'X-Trace', value: 't' }] }}
        onClose={onClose}
      />,
    )

    expect(screen.getByRole('dialog', { name: 'Resend message' })).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Payload'), { target: { value: '{"id":2}' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))

    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(publishCoreMessage.mock.calls[0][0]).toEqual(
      expect.objectContaining({ connection_id: 'conn-1', subject: 'orders.new', data: '{"id":2}', headers: { 'X-Trace': ['t'] } }),
    )
  })

  it('names a refused permission calmly instead of as an error', async () => {
    publishCoreMessage.mockRejectedValue(
      new AccessDeniedError('Failed to publish message: no permission to publish to "$SRV.STATS"', {
        status: 'denied',
        operation: 'publish',
        subject: '$SRV.STATS',
      }),
    )
    render(
      <CorePublishDialog connectionId="conn-1" mode="resend" initial={{ subject: '$SRV.STATS', payload: '', headers: [] }} onClose={vi.fn()} />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))

    const notice = await screen.findByTestId('access-denied-notice')
    expect(notice).toHaveTextContent('publish to $SRV.STATS')
    expect(screen.queryByText(/Failed to publish message/)).not.toBeInTheDocument()
  })

  it('keeps the reply subject fixed and shows a failure inline', async () => {
    publishCoreMessage.mockRejectedValue(new Error('Failed to publish message: nats: connection closed'))
    const onClose = vi.fn()
    render(
      <CorePublishDialog connectionId="conn-1" mode="reply" initial={{ subject: '_INBOX.x', payload: '', headers: [] }} onClose={onClose} />,
    )

    expect(screen.getByRole('dialog', { name: 'Reply to request' })).toBeInTheDocument()
    expect(screen.getByLabelText('Reply subject')).toHaveAttribute('readonly')
    fireEvent.click(screen.getByRole('button', { name: 'Send reply' }))

    expect(await screen.findByText(/connection closed/)).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('sends once on Cmd/Ctrl+Enter in the payload editor', async () => {
    publishCoreMessage.mockResolvedValue(undefined)
    const onClose = vi.fn()
    render(
      <CorePublishDialog connectionId="conn-1" mode="reply" initial={{ subject: '_INBOX.x', payload: 'pong', headers: [] }} onClose={onClose} />,
    )

    fireEvent.keyDown(screen.getByLabelText('Payload'), { key: 'Enter', ctrlKey: true })

    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(publishCoreMessage).toHaveBeenCalledTimes(1)
  })

  it('blocks a wildcard subject with a reason', () => {
    render(
      <CorePublishDialog connectionId="conn-1" mode="resend" initial={{ subject: 'orders.*', payload: '', headers: [] }} onClose={vi.fn()} />,
    )

    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled()
    expect(screen.getByText('Publish to a literal subject, without * or > wildcards')).toBeInTheDocument()
  })

  it('asks before it sends a payload as typed when the mappings did not load', async () => {
    hoisted.lookup = 'failed'
    publishCoreMessage.mockResolvedValue(undefined)
    const onClose = vi.fn()
    render(
      <CorePublishDialog connectionId="conn-1" mode="resend" initial={{ subject: 'orders.new', payload: '{}', headers: [] }} onClose={onClose} />,
    )
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled()

    fireEvent.click(screen.getByRole('button', { name: 'Send as typed' }))
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    hoisted.lookup = 'ready'
  })

  it('says which stream stores the message it sends', () => {
    stream.of = (subject) => (subject === 'texts.a' ? { name: 'TEXTS' } : null)
    render(<CorePublishDialog connectionId="conn-1" mode="resend" initial={{ subject: 'core.tick', payload: '{}', headers: [] }} onClose={vi.fn()} />)
    expect(screen.getByText(/no stream stores it/)).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('Subject'), { target: { value: 'texts.a' } })
    expect(screen.getByText(/the stream TEXTS stores it/)).toBeInTheDocument()

    stream.of = () => undefined
    fireEvent.change(screen.getByLabelText('Subject'), { target: { value: 'texts.b' } })
    expect(screen.getByText(/A stream that takes this subject stores it too/)).toBeInTheDocument()
  })

  it('answers a protobuf request with the reply type that belongs to it', async () => {
    publishCoreMessage.mockResolvedValue(undefined)
    render(
      <CorePublishDialog
        connectionId="conn-1"
        mode="reply"
        initial={{ subject: '_INBOX.1', payload: '{"id":"77"}', headers: [], requestType: 'billing.GetInvoiceRequest', requestSourceId: 'src' }}
        onClose={vi.fn()}
      />,
    )
    expect(screen.getByText(/Encoded as Protobuf/)).toHaveTextContent('Encoded as Protobuf billing.GetInvoiceResponse.')
    fireEvent.click(screen.getByRole('button', { name: 'Send reply' }))

    await waitFor(() => expect(publishCoreMessage).toHaveBeenCalled())
    expect(publishCoreMessage.mock.calls[0][0]).toMatchObject({ message_type: 'billing.GetInvoiceResponse', source_id: 'src', subject: '_INBOX.1' })
  })

  it('sends a reply to any other request as typed', async () => {
    publishCoreMessage.mockResolvedValue(undefined)
    render(<CorePublishDialog connectionId="conn-1" mode="reply" initial={{ subject: '_INBOX.1', payload: 'pong', headers: [] }} onClose={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Send reply' }))

    await waitFor(() => expect(publishCoreMessage).toHaveBeenCalled())
    expect(publishCoreMessage.mock.calls[0][0].message_type).toBeUndefined()
  })
})
