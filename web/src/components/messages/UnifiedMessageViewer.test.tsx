import { describe, expect, it, vi } from 'vitest'
import { useLayoutEffect } from 'react'
import { fireEvent, render, screen, waitFor } from '@/test/utils'
import { NO_FRAMING } from '@/api/framing'
import type { MappingItem } from '@/api/mappings'
import type { SelectedMessage } from '@/types/messages'
import UnifiedMessageViewer from './UnifiedMessageViewer'

const mapped = vi.hoisted(() => ({ items: [] as MappingItem[] }))

vi.mock('@/contexts/mappings', () => ({
  useMappingItems: () => ({ data: mapped.items }),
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

describe('UnifiedMessageViewer', () => {
  it('shows the mapped type of a message from the first frame of its selection', () => {
    mapped.items = [
      { id: 'm1', pattern: 'orders.*', messageType: 'shop.Order', sourceId: 'src-1', framing: NO_FRAMING, createdAt: 1, updatedAt: 1 },
    ]
    const frames: string[] = []
    function Frame({ message }: { message: SelectedMessage | null }) {
      useLayoutEffect(() => {
        frames.push(document.body.textContent ?? '')
      })
      return <UnifiedMessageViewer streamName="ORDERS" connectionId="conn-1" selectedMessage={message} />
    }

    const view = render(<Frame message={null} />)
    frames.length = 0
    view.rerender(<Frame message={{ ...protoMessage(4, 'raw'), decoded: undefined, decodedType: undefined }} />)

    expect(frames[0]).toContain('shop.Order')
    expect(frames[0]).not.toContain('Not configured')
    mapped.items = []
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

  it('deletes the message it shows, and nothing when its sequence stands for another one now', async () => {
    const onDeleted = vi.fn()
    api.deleteMessage.mockResolvedValue(undefined)
    api.getMessage.mockResolvedValueOnce({ sequence: 42, subject: 'orders.created', timestamp: 999 })
    render(<UnifiedMessageViewer streamName="ORDERS" connectionId="conn-1" selectedMessage={protoMessage(42, 'mine')} onDeleted={onDeleted} />)
    const remove = screen.getByRole('button', { name: /delete/i })

    fireEvent.click(remove)
    await waitFor(() => expect(api.getMessage).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(remove).toBeEnabled())
    expect(api.deleteMessage).not.toHaveBeenCalled()

    api.getMessage.mockResolvedValueOnce({ sequence: 42, subject: 'orders.created', timestamp: 0 })
    fireEvent.click(remove)
    await waitFor(() => expect(onDeleted).toHaveBeenCalledWith({ connectionId: 'conn-1', streamName: 'ORDERS', sequence: 42 }))
    expect(api.deleteMessage).toHaveBeenCalledTimes(1)
  })

  it('refuses to act on a message by a sequence a number cannot hold, and says why', () => {
    const message = { ...protoMessage(9007199254740992, 'huge'), exact_sequence: '9007199254740993', truncated: true }
    render(<UnifiedMessageViewer streamName="ORDERS" connectionId="conn-1" selectedMessage={message} />)

    expect(screen.getByRole('heading', { name: 'Message #9007199254740993' })).toBeInTheDocument()
    expect(screen.getByTestId('inexact-sequence')).toHaveTextContent('Sequence 9007199254740993 is above 9007199254740991')
    expect(screen.queryByRole('button', { name: /delete|bookmark|load full/i })).toBeNull()
  })
})
