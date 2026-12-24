import { beforeEach, describe, it, expect, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { act, fireEvent, render, screen } from '@/test/utils'
import type { ConsumerCreateRequest } from '@/types/management'
import type { ConsumerInfo } from '@/types/nats'
import { UnsavedChangesContext } from '../common/unsavedChanges'
import StreamConsumersTab from './StreamConsumersTab'

const policy = vi.hoisted(() => ({ readOnly: false }))
/** Each test has a stream of its own, as the drafts outlive a tab. */
const outlet = vi.hoisted(() => ({ streamName: 'ORDERS-0', tests: 0 }))
const list = vi.hoisted(() => ({ isLoading: false, data: [] as ConsumerInfo[], updatedAt: 0, refetch: vi.fn() }))

vi.mock('react-router-dom', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-router-dom')>()),
  useOutletContext: () => ({
    scope: { connectionId: 'conn-1', streamName: outlet.streamName },
    connectionId: 'conn-1',
    streamName: outlet.streamName,
  }),
}))

vi.mock('@/contexts/connection', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/contexts/connection')>()),
  useConnectionPolicy: () => ({ readOnly: policy.readOnly, label: null }),
  useServerCapabilities: () => ({ unsupportedReason: () => undefined }),
}))

const mutation = { mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false }

vi.mock('@/contexts/streams', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/contexts/streams')>()),
  useConsumers: () => ({
    data: list.isLoading ? undefined : list.data,
    isLoading: list.isLoading,
    error: null,
    refetch: list.refetch,
    isFetching: list.isLoading,
    dataUpdatedAt: list.updatedAt,
    errorUpdatedAt: 0,
  }),
  useStreamDetail: () => ({ data: undefined }),
  useCreateConsumer: () => mutation,
  useUpdateConsumer: () => mutation,
  useDeleteConsumer: () => mutation,
  usePauseConsumer: () => mutation,
  useResumeConsumer: () => mutation,
  useResetConsumer: () => mutation,
  useUnpinConsumer: () => mutation,
}))

vi.mock('./consumers/ConsumerView', () => ({
  ConsumerView: ({ consumer, onEdit }: { consumer: ConsumerInfo; onEdit: () => void }) => (
    <>
      <h2>{consumer.name}</h2>
      <button type="button" onClick={onEdit}>
        Edit
      </button>
    </>
  ),
}))

vi.mock('./consumers/ConsumerEditor', () => ({
  ConsumerEditor: ({ title, value, onChange }: { title: string; value: ConsumerCreateRequest; onChange: (next: ConsumerCreateRequest) => void }) => (
    <label>
      {title}
      <input value={value.description ?? ''} onChange={(e) => onChange({ ...value, description: e.target.value })} />
    </label>
  ),
}))

beforeEach(() => {
  outlet.streamName = `ORDERS-${++outlet.tests}`
  list.refetch.mockReset().mockResolvedValue(undefined)
})

function renderTab(readOnly: boolean, isLoading = false) {
  policy.readOnly = readOnly
  list.isLoading = isLoading
  render(
    <MemoryRouter>
      <StreamConsumersTab />
    </MemoryRouter>,
  )
}

const tabAt = (entry: string) => (
  <MemoryRouter initialEntries={[entry]}>
    <StreamConsumersTab />
  </MemoryRouter>
)

const consumer = (name: string) =>
  ({ name, num_pending: 0, num_ack_pending: 0, config: { deliver_policy: 'all', ack_policy: 'explicit' } }) as ConsumerInfo

describe('StreamConsumersTab with no consumer selected', () => {
  it('offers to create a consumer', () => {
    renderTab(false)
    expect(screen.getByRole('button', { name: 'Create New Consumer' })).toBeInTheDocument()
  })

  it('offers no create button on a read-only connection', () => {
    renderTab(true)
    expect(screen.queryByRole('button', { name: 'Create New Consumer' })).not.toBeInTheDocument()
  })
})

describe('StreamConsumersTab while the consumers load', () => {
  it('shows neither the empty pane nor the create offer', () => {
    renderTab(false, true)
    expect(screen.queryByText(/Select a consumer/)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Create New Consumer' })).not.toBeInTheDocument()
  })
})

describe('StreamConsumersTab opened through a consumer link', () => {
  it('waits for a fresh list when the cached one lacks the linked consumer', () => {
    policy.readOnly = false
    list.isLoading = false
    list.data = [consumer('worker')]
    list.updatedAt = 1
    list.refetch.mockReturnValue(new Promise(() => {}))
    const view = render(tabAt('/?consumer=audit'))

    expect(list.refetch).toHaveBeenCalled()
    expect(screen.queryByText(/Select a consumer/)).not.toBeInTheDocument()

    list.data = [consumer('worker'), consumer('audit')]
    list.updatedAt = 2
    view.rerender(tabAt('/?consumer=audit'))
    expect(screen.getByRole('heading', { name: 'audit' })).toBeInTheDocument()
  })

  it('handles a link that arrives while the list is still loading once', () => {
    policy.readOnly = false
    list.isLoading = true
    list.updatedAt = 0
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})

    render(tabAt('/?consumer=ghost'))

    expect(errors.mock.calls.flat().join(' ')).not.toMatch(/Maximum update depth/)
    expect(list.refetch).not.toHaveBeenCalled()
    errors.mockRestore()
  })

  it('says that a linked consumer is gone once the fresh list does not have it', async () => {
    policy.readOnly = false
    list.isLoading = false
    list.data = [consumer('worker')]
    list.updatedAt = 1
    render(tabAt('/?consumer=gone'))

    expect(await screen.findByText('Consumer "gone" not found')).toBeInTheDocument()
    expect(list.refetch).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getAllByRole('button', { name: 'All consumers' })[0])
    expect(screen.getByText(/Select a consumer/)).toBeInTheDocument()
  })
})

describe('StreamConsumersTab with an edited draft', () => {
  const leave = vi.fn((action: () => void, losesInput?: boolean) => {
    if (!losesInput) action()
  })

  function renderEdited(edit: boolean) {
    policy.readOnly = false
    list.isLoading = false
    list.data = [consumer('worker'), consumer('audit')]
    list.updatedAt = 1
    leave.mockClear()
    render(
      <UnsavedChangesContext.Provider value={{ setDirty: () => undefined, leave }}>{tabAt('/')}</UnsavedChangesContext.Provider>,
    )
    fireEvent.click(screen.getByRole('link', { name: /worker/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
    if (edit) fireEvent.change(screen.getByLabelText('worker'), { target: { value: 'mine' } })
  }

  it.each([
    ['another consumer', () => fireEvent.click(screen.getByRole('link', { name: /audit/ }))],
    ['the list on a phone', () => fireEvent.click(screen.getByRole('button', { name: 'All consumers' }))],
  ])('asks before it drops the draft for %s', (_name, go) => {
    renderEdited(true)
    go()
    expect(screen.getByLabelText('worker')).toHaveValue('mine')

    act(() => leave.mock.lastCall?.[0]())
    expect(screen.queryByLabelText('worker')).toBeNull()
  })

  it('does not ask when nothing was edited', () => {
    renderEdited(false)
    fireEvent.click(screen.getByRole('link', { name: /audit/ }))
    expect(screen.getByRole('heading', { name: 'audit' })).toBeInTheDocument()
  })

  it('asks before a new consumer replaces an unsaved one', () => {
    renderEdited(false)
    fireEvent.click(screen.getByRole('button', { name: 'New' }))
    fireEvent.change(screen.getByLabelText('Create New Consumer'), { target: { value: 'mine' } })
    fireEvent.click(screen.getByRole('link', { name: /audit/ }))
    expect(screen.getByLabelText('Create New Consumer')).toHaveValue('mine')
  })

  it('keeps the edit when somebody deletes the consumer, and offers to create it again', async () => {
    policy.readOnly = false
    list.isLoading = false
    list.data = [consumer('worker'), consumer('audit')]
    list.updatedAt = 1
    const view = render(tabAt('/'))
    fireEvent.click(screen.getByRole('link', { name: /worker/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
    fireEvent.change(screen.getByLabelText('worker'), { target: { value: 'mine' } })

    list.data = [consumer('audit')]
    list.updatedAt = 2
    view.rerender(tabAt('/'))

    expect(await screen.findByText(/Your changes were not saved/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Create it again' }))
    expect(screen.getByLabelText('Create New Consumer')).toHaveValue('mine')
  })

  it('does not carry an open edit over to a new consumer', () => {
    renderEdited(false)
    fireEvent.click(screen.getByRole('button', { name: 'New' }))
    fireEvent.click(screen.getByRole('link', { name: /audit/ }))
    expect(screen.getByRole('heading', { name: 'audit' })).toBeInTheDocument()
    expect(screen.queryByLabelText('audit')).not.toBeInTheDocument()
  })
})
