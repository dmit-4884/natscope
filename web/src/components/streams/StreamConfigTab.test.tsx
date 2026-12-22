import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useState } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { fireEvent, render, screen, waitFor } from '@/test/utils'
import StreamConfigTab from './StreamConfigTab'

const mutation = { mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false }

const detail = {
  name: 'ORDERS',
  subjects: ['orders.>'],
  messages: 0,
  bytes: 0,
  consumer_count: 0,
  created: 0,
  config: {
    retention: 'limits',
    max_msgs: -1,
    max_bytes: -1,
    max_age: 0,
    republish: { src: 'orders.>', dest: 'echo.>' },
    sources: [{ name: 'EU', opt_start_time: '2026-07-31T10:00:00.123456789Z', subject_transforms: [{ src: 'eu.>', dest: 'orders.eu.>' }] }],
  },
}

vi.mock('react-router-dom', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-router-dom')>()),
  useOutletContext: () => ({ scope: { connectionUrl: 'nats://a', streamName: 'ORDERS' }, connectionId: 'c1', streamName: 'ORDERS' }),
}))
vi.mock('@/contexts/connection', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/contexts/connection')>()),
  useConnectionPolicy: () => ({ readOnly: false, label: null, known: true }),
  useActiveConnection: () => ({ connectionId: 'c1', connection: null, isLoading: false, isConnected: false }),
  useServerCapabilities: () => ({ unsupportedReason: () => undefined }),
}))
vi.mock('@/contexts/streams', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/contexts/streams')>()),
  useStreamDetail: () => ({ data: detail, isLoading: false, error: null, refetch: vi.fn(), isFetching: false }),
  useUpdateStream: () => mutation,
  useDeleteStream: () => mutation,
  usePurgeStream: () => mutation,
  useSealStream: () => mutation,
}))
vi.mock('@/stores/streamTabState/configEditorStore', () => ({
  useConfigEditorEntry: () => {
    const [entry, setEntry] = useState<object>({ isEditing: true, editorMode: 'form', formDraft: null })
    return [entry, (patch: object) => setEntry((prev) => ({ ...prev, ...patch }))]
  },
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
    render(<MemoryRouter><StreamConfigTab /></MemoryRouter>)
  })

  it('leaves the sources as they are when another field is edited', async () => {
    fireEvent.change(screen.getByPlaceholderText('Optional description'), { target: { value: 'edited' } })

    const config = await save()

    expect(config.description).toBe('edited')
    expect(config.sources).toEqual(detail.config.sources)
    expect(config.republish).toEqual(detail.config.republish)
  })

  it('tells the server to clear a republish the user emptied', async () => {
    fireEvent.click(screen.getByRole('button', { name: /^Republish/ }))
    fireEvent.change(screen.getByDisplayValue('echo.>'), { target: { value: '' } })
    fireEvent.change(screen.getAllByDisplayValue('orders.>').slice(-1)[0], { target: { value: '' } })

    expect((await save()).republish).toBeNull()
  })
})
