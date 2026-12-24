import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useLayoutEffect, type ComponentProps } from 'react'
import { Code, ConnectError } from '@connectrpc/connect'
import { fireEvent, render, screen, waitFor } from '@/test/utils'
import type { SelectedMessage } from '@/types/messages'
import UnifiedMessageViewer from './UnifiedMessageViewer'

vi.mock('@/contexts/mappings', () => ({
  useCreateMapping: () => ({ mutate: vi.fn(), isPending: false }),
}))

vi.mock('@/api/decode', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/decode')>()),
  decodeMessage: () => new Promise(() => {}),
}))

vi.mock('@/contexts/streams', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/contexts/streams')>()),
  useStreamDetail: () => ({ data: undefined }),
}))

const api = vi.hoisted(() => ({ getMessage: vi.fn(), deleteMessage: vi.fn() }))

vi.mock('@/api/messages', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/messages')>()),
  getMessage: api.getMessage,
}))

vi.mock('@/api/management', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/management')>()),
  deleteMessage: api.deleteMessage,
}))

vi.mock('@/contexts/connection', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/contexts/connection')>()),
  useConnectionPolicy: () => ({ readOnly: false, label: null }),
}))

vi.mock('@/contexts/settings', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/contexts/settings')>()),
  useConfirmation: () => ({ enabled: false, disable: vi.fn() }),
}))

vi.mock('@/api/bookmarks', () => ({ listBookmarks: () => Promise.resolve([]) }))

vi.mock('./MessageConsumers', () => ({ MessageConsumers: () => null }))

function protoMessage(seq: number, name: string): SelectedMessage {
  return {
    id: `history-${seq}`,
    sequence: seq,
    subject: 'orders.created',
    timestamp: 0,
    data_base64: btoa('\u0006' + name),
    data_size: name.length + 1,
    content_type: 'binary',
    decoded: { name },
    decodedType: 'shop.Order',
  }
}

/** The message as the server has it. */
const stored = (sequence: number, change: object = {}) => ({
  sequence, subject: 'orders.created', timestamp: 0, data_base64: btoa('\u0006mine'), data_size: 5, content_type: 'binary',
  decoded: { name: 'mine' }, decoded_type: 'shop.Order', ...change,
})

const show = (message: SelectedMessage, props: Partial<ComponentProps<typeof UnifiedMessageViewer>> = {}) =>
  render(<UnifiedMessageViewer streamName="ORDERS" connectionId="conn-1" selectedMessage={message} {...props} />)

describe('UnifiedMessageViewer', () => {
  beforeEach(() => {
    api.getMessage.mockReset().mockReturnValue(new Promise(() => {}))
    api.deleteMessage.mockReset()
  })

  it('does not ask for a mapping before the server has looked for one', async () => {
    api.getMessage.mockResolvedValue(stored(4, { decoded: { name: 'ann' }, decoded_type: 'shop.Order' }))
    show({ ...protoMessage(4, 'raw'), decoded: undefined, decodedType: undefined })
    expect(screen.queryByText('Not configured')).toBeNull()
    expect(await screen.findByText('shop.Order')).toBeInTheDocument()
  })

  it('shows a newly selected message in its first frame, not the one before it', () => {
    const frames: string[] = []
    function Frame({ message }: { message: SelectedMessage }) {
      useLayoutEffect(() => {
        frames.push(document.body.textContent ?? '')
      })
      return <UnifiedMessageViewer streamName="ORDERS" connectionId="conn-1" selectedMessage={message} />
    }

    const view = render(<Frame message={protoMessage(1, 'picked')} />)
    frames.length = 0
    view.rerender(<Frame message={protoMessage(2, 'guessed')} />)

    expect(frames[0]).toContain('Message #2')
    expect(frames[0]).toContain('guessed')
    expect(frames[0]).not.toContain('picked')
  })

  it('shows the decoded payload in the first frame of a selection', () => {
    const frames: string[] = []
    function Frame({ message }: { message: SelectedMessage | null }) {
      useLayoutEffect(() => {
        frames.push(document.body.textContent ?? '')
      })
      return <UnifiedMessageViewer streamName="ORDERS" connectionId="conn-1" selectedMessage={message} />
    }

    const view = render(<Frame message={null} />)
    frames.length = 0
    view.rerender(<Frame message={protoMessage(3, 'decoded-at-once')} />)

    expect(frames[0]).toContain('Decoded Protobuf')
    expect(frames[0]).not.toContain('UTF-8')
  })

  it('deletes the message it shows', async () => {
    const onDeleted = vi.fn()
    api.deleteMessage.mockResolvedValue(undefined)
    api.getMessage.mockResolvedValue(stored(42))
    show(protoMessage(42, 'mine'), { onDeleted })
    fireEvent.click(screen.getByRole('button', { name: /delete/i }))
    await waitFor(() => expect(onDeleted).toHaveBeenCalledWith({ connectionId: 'conn-1', streamName: 'ORDERS', sequence: 42 }))
    expect(api.deleteMessage).toHaveBeenCalledTimes(1)
  })

  it('closes a message that turns out to be gone when it is deleted, without calling that a failure', async () => {
    const onDeleted = vi.fn()
    api.getMessage.mockResolvedValueOnce(stored(42)).mockRejectedValue(new ConnectError('message not found', Code.NotFound))
    show(protoMessage(42, 'mine'), { onDeleted })
    fireEvent.click(screen.getByRole('button', { name: /delete/i }))
    await waitFor(() => expect(onDeleted).toHaveBeenCalled())
    expect(api.deleteMessage).not.toHaveBeenCalled()
  })

  it('asks the stream when the answer to a deletion is lost', async () => {
    const onDeleted = vi.fn()
    api.getMessage.mockResolvedValueOnce(stored(42)).mockResolvedValueOnce(stored(42)).mockRejectedValue(new ConnectError('message not found', Code.NotFound))
    api.deleteMessage.mockRejectedValue(new ConnectError('no answer', Code.DeadlineExceeded))
    show(protoMessage(42, 'mine'), { onDeleted })
    fireEvent.click(screen.getByRole('button', { name: /delete/i }))
    await waitFor(() => expect(onDeleted).toHaveBeenCalled())
  })

  it('shows neither the old message nor the new one when the number stands for another message now', async () => {
    api.getMessage.mockResolvedValue(stored(42, { timestamp: 999, decoded: { name: 'theirs' } }))
    const onOpenNumber = vi.fn()
    show(protoMessage(42, 'mine'), { onOpenNumber })
    expect(await screen.findByTestId('message-replaced')).toHaveTextContent('#42 is another message now')
    expect(document.body).not.toHaveTextContent(/mine|theirs/)
    expect(screen.queryByRole('button', { name: /delete|resend|bookmark/i })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Open the new #42' }))
    expect(onOpenNumber).toHaveBeenCalledWith(42)
  })

  it('says that a message left the stream and offers nothing that needs it there', async () => {
    api.getMessage.mockRejectedValue(new ConnectError('message not found', Code.NotFound))
    show(protoMessage(42, 'mine'))
    expect(await screen.findByTestId('message-gone')).toBeInTheDocument()
    expect(document.body).toHaveTextContent('mine')
    expect(screen.queryByRole('button', { name: /delete|bookmark/i })).toBeNull()
  })

  it('shows a decoded false and an empty message of defaults', () => {
    show({ ...protoMessage(5, 'x'), decoded: false })
    expect(screen.getByRole('tab', { name: 'Decoded' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByText('false')).toBeInTheDocument()
  })

  it('reads the whole payload before it is sent again, and hands over the stored bytes', async () => {
    const onResend = vi.fn()
    const whole = btoa('{"a":1,"b":"' + 'x'.repeat(50) + '"}')
    api.getMessage.mockImplementation((_c: string, _s: string, _seq: number, _signal: unknown, max: number) =>
      Promise.resolve({ ...stored(6), decoded: undefined, decoded_type: undefined, content_type: 'json', data_base64: max === 0 ? whole : whole.slice(0, 8), truncated: max !== 0 }),
    )
    show({ ...protoMessage(6, ''), decoded: undefined, decodedType: undefined, content_type: 'json', data_base64: whole.slice(0, 8), truncated: true }, { onResend })
    fireEvent.click(screen.getByRole('button', { name: 'Resend message' }))
    await waitFor(() => expect(onResend).toHaveBeenCalled())
    expect(onResend.mock.calls[0][0].original.dataBase64).toBe(whole)
  })

  it('refuses to act on a message by a sequence a number cannot hold, and says why', () => {
    const message = { ...protoMessage(9007199254740992, 'huge'), exact_sequence: '9007199254740993', truncated: true }
    render(<UnifiedMessageViewer streamName="ORDERS" connectionId="conn-1" selectedMessage={message} />)

    expect(screen.getByRole('heading', { name: 'Message #9007199254740993' })).toBeInTheDocument()
    expect(screen.getByTestId('inexact-sequence')).toHaveTextContent('Sequence 9007199254740993 is above 9007199254740991')
    expect(screen.queryByRole('button', { name: /delete|bookmark|load full/i })).toBeNull()
  })
})
