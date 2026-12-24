import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { Code, ConnectError } from '@connectrpc/connect'
import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@/test/utils'
import { dropConnectionDrafts } from '@/stores/drafts/draftStore'
import { useStreamEditDraft } from '@/stores/drafts/editorDrafts'
import StreamConfigTab from './StreamConfigTab'

const failure = vi.hoisted(() => ({ error: null as Error | null }))

const mutation = { mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false }

const detail = {
  name: 'ORDERS',
  subjects: ['orders.>'],
  messages: 0,
  bytes: 0,
  consumer_count: 0,
  created: 0,
  config: {
    name: 'ORDERS', retention: 'limits',
    max_msgs: -1,
    max_bytes: -1,
    max_age: 0,
    republish: { src: 'orders.>', dest: 'echo.>' },
    sources: [{ name: 'EU', opt_start_time: '2026-07-31T10:00:00.123456789Z', subject_transforms: [{ src: 'eu.>', dest: 'orders.eu.>' }] }],
  },
}

vi.mock('react-router-dom', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-router-dom')>()),
  useOutletContext: () => ({ scope: { connectionId: 'c1', streamName: 'ORDERS' }, connectionId: 'c1', streamName: 'ORDERS' }),
}))
vi.mock('@/contexts/connection', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/contexts/connection')>()),
  useConnectionPolicy: () => ({ readOnly: false, label: null, known: true }),
  useActiveConnection: () => ({ connectionId: 'c1', connection: null, isLoading: false, isConnected: false }),
  useServerCapabilities: () => ({ unsupportedReason: () => undefined }),
}))
vi.mock('@/contexts/streams', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/contexts/streams')>()),
  useStreamDetail: () => ({ data: detail, isLoading: false, error: failure.error, refetch: vi.fn(), isFetching: false }),
  useUpdateStream: () => mutation,
  useDeleteStream: () => mutation,
  usePurgeStream: () => mutation,
  useSealStream: () => mutation,
}))
async function save() {
  fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Confirm Changes' }))
  await waitFor(() => expect(mutation.mutateAsync).toHaveBeenCalled())
  return mutation.mutateAsync.mock.lastCall?.[0].config
}

describe('StreamConfigTab', () => {
  beforeEach(() => {
    mutation.mutateAsync.mockReset().mockResolvedValue(undefined)
    dropConnectionDrafts('c1')
    failure.error = null
    const { result } = renderHook(() => useStreamEditDraft({ connectionId: 'c1', streamName: 'ORDERS' }))
    act(() => result.current.patch({ isEditing: true }))
    render(<MemoryRouter><StreamConfigTab /></MemoryRouter>)
  })

  it('sends only the field the user edited, so what others changed meanwhile stays', async () => {
    fireEvent.change(screen.getByPlaceholderText('Optional description'), { target: { value: 'edited' } })

    const config = await save()

    expect(config).toEqual({ description: 'edited' })
  })

  it('tells the server to clear a republish the user emptied', async () => {
    fireEvent.click(screen.getByRole('button', { name: /^Republish/ }))
    fireEvent.change(screen.getByDisplayValue('echo.>'), { target: { value: '' } })
    fireEvent.change(screen.getAllByDisplayValue('orders.>').slice(-1)[0], { target: { value: '' } })

    expect((await save()).republish).toBeNull()
  })

  it('shows what NATS refused at the field, until the field changes', async () => {
    mutation.mutateAsync.mockRejectedValue(new ConnectError('duplicates window can not be larger then server limit of 1m', Code.InvalidArgument))
    fireEvent.click(screen.getByRole('button', { name: 'Advanced Options' }))
    fireEvent.change(screen.getByLabelText('Duplicate Window'), { target: { value: '1h' } })
    await save()

    expect(await screen.findByText(/NATS refused it: Duplicates window can not be larger/)).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.change(screen.getByLabelText('Duplicate Window'), { target: { value: '50s' } })
    expect(screen.queryByText(/NATS refused it/)).toBeNull()
  })

  it('locks what NATS never changes and offers what it does', () => {
    fireEvent.click(screen.getByRole('button', { name: 'Advanced Options' }))
    fireEvent.click(screen.getByRole('button', { name: 'Mirror' }))
    fireEvent.click(screen.getByRole('button', { name: 'Placement' }))
    expect(screen.getByLabelText('Counter Stream')).toBeDisabled()
    expect(within(screen.getByTestId('field-Mirror')).getByLabelText('Source stream name')).toBeDisabled()
    for (const name of ['Allow Rollup', 'Deny Delete', 'No Ack', 'Cluster']) expect(screen.getByLabelText(name)).toBeEnabled()
  })

  it('keeps the form and the edit when a later refresh of the stream fails', async () => {
    fireEvent.change(screen.getByPlaceholderText('Optional description'), { target: { value: 'edited' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }))
    failure.error = new Error('the connection is down')
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }))

    fireEvent.change(screen.getByPlaceholderText('Optional description'), { target: { value: 'edited twice' } })
    expect(screen.getByPlaceholderText('Optional description')).toHaveValue('edited twice')
    expect(screen.getByText(/the connection is down/)).toBeInTheDocument()
  })
})
