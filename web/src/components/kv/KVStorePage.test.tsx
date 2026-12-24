import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { Code, ConnectError } from '@connectrpc/connect'
import { ErrorInfoSchema } from '@/gen/google/rpc/error_details_pb'
import { act, fireEvent, render, screen, waitFor, within } from '@/test/utils'
import type { KVDecodedValue } from '@/types/management'
import KVStorePage from './KVStorePage'

const keys = vi.hoisted(() => ({
  list: { keys: ['alpha', 'beta'], truncated: false },
  filters: [] as Array<string | undefined>,
  lookups: {} as Record<string, string[]>,
  lookupFilters: [] as string[],
  buckets: [] as Array<{ bucket: string; values: number; bytes: number; history?: number; limit_marker_ttl?: number; mirror_of?: string }>,
  watch: {
    status: 'off' as string,
    error: undefined as string | undefined,
    changes: [] as Array<{ key: string; operation: string; revision: number; created: number; value: string; size: number }>,
    restart: () => {},
  },
  watchEnabled: [] as boolean[],
  revisions: {} as Record<string, number>,
  keyError: null as Error | null,
  /** The value read before keyError stays in the cache. */
  keepsLastValue: false,
  refetchKey: vi.fn(),
  readKey: vi.fn(),
  target: null as { messageType: string; sourceId: string; pattern?: string } | null,
  lookup: 'ready',
}))

const entries: Record<
  string,
  { key: string; value: string; revision: number; created: number; operation: string; ttl?: number; decoded?: KVDecodedValue }
> = {
  proto: {
    key: 'proto',
    value: btoa('\x08\x01'),
    revision: 6,
    created: 0,
    operation: 'PUT',
    decoded: {
      messageType: 'shop.Order', sourceId: 'src-1', auto: false, data: { id: 1 },
      notes: {
        status: 'partial', validBytes: 2, issueCount: 1,
        issues: [{ kind: 'unknown_field', path: '', number: 1, wireType: 'varint', size: 2, detail: '' }],
      },
    },
  },
  alpha: { key: 'alpha', value: btoa('first value'), revision: 1, created: 0, operation: 'PUT' },
  beta: { key: 'beta', value: btoa('second value'), revision: 2, created: 0, operation: 'PUT' },
  blob: { key: 'blob', value: btoa('\x08\x96\x01\xff\xfe'), revision: 4, created: 0, operation: 'PUT' },
  session: { key: 'session', value: btoa('s'), revision: 3, created: Date.UTC(2026, 9, 9, 12, 0, 0), operation: 'PUT', ttl: 90_000_000_000 },
}

const mutation = { mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false }

vi.mock('react-router-dom', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-router-dom')>()),
  useOutletContext: () => ({ connectionId: 'conn-1', currentConnection: null }),
}))

vi.mock('@/contexts/connection', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/contexts/connection')>()),
  useConnectionPolicy: () => ({ readOnly: false, label: null, known: true }),
}))

vi.mock('@/contexts/kv', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/contexts/kv')>()),
  useKVBuckets: () => ({ data: keys.buckets }),
  useKVKeys: (_conn: string, _bucket: string, filter?: string, enabled = true) => {
    keys.filters.push(filter)
    if (!enabled) return { data: undefined, isLoading: false, error: null, refetch: vi.fn() }
    if (filter && filter in keys.lookups) {
      keys.lookupFilters.push(filter)
      return { data: { keys: keys.lookups[filter], truncated: false }, isLoading: false, error: null, refetch: vi.fn() }
    }
    return { data: keys.list, isLoading: false, error: null, refetch: vi.fn() }
  },
  useKVKey: (_conn: string, _bucket: string, key?: string) => ({
    data: key && (!keys.keyError || keys.keepsLastValue) ? { ...entries[key], revision: keys.revisions[key] ?? entries[key].revision } : undefined,
    isLoading: false,
    error: key ? keys.keyError : null,
    refetch: keys.refetchKey,
  }),
  useKVWatch: (_conn: string, _bucket: string, _filter: string, enabled: boolean) => {
    keys.watchEnabled.push(enabled)
    return enabled ? keys.watch : { ...keys.watch, status: 'off', changes: [] }
  },
  useReadKVKey: () => keys.readKey,
  useKVKeyHistory: () => ({ data: undefined, isLoading: false, error: null }),
  usePutKVKey: () => mutation,
  useDeleteKVKey: () => mutation,
  usePurgeKVKey: () => mutation,
  useDeleteKVBucket: () => mutation,
  usePurgeKVBucket: () => mutation,
}))

vi.mock('./useKVProtoTarget', () => ({
  useKVProtoTarget: () => ({ target: keys.target, lookup: keys.lookup, lookupError: null, retryLookup: vi.fn() }),
}))

function renderPage() {
  render(
    <MemoryRouter initialEntries={['/c/conn-1/kv/CONFIG']}>
      <Routes>
        <Route path="/c/:connectionId/kv/:bucketName" element={<KVStorePage />} />
        <Route path="/c/:connectionId/kv/:bucketName/edit" element={<p>edit page</p>} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('KVStorePage', () => {
  beforeEach(() => {
    keys.list = { keys: ['alpha', 'beta'], truncated: false }
    keys.filters = []
    keys.lookups = {}
    keys.lookupFilters = []
    keys.buckets = []
    keys.watch = { status: 'live', error: undefined, changes: [], restart: vi.fn() }
    keys.watchEnabled = []
    keys.revisions = {}
    keys.keyError = null
    keys.keepsLastValue = false
    keys.refetchKey.mockReset()
    keys.target = null
    keys.lookup = 'ready'
    mutation.mutateAsync.mockReset()
  })

  it('sends a mirror to the bucket it mirrors instead of listing no keys', () => {
    keys.buckets = [{ bucket: 'CONFIG', values: 190, bytes: 1, mirror_of: 'CONFIG_US' }]
    keys.list = { keys: [], truncated: false }

    renderPage()

    expect(screen.getByRole('link', { name: 'CONFIG_US' })).toHaveAttribute('href', '/c/conn-1/kv/CONFIG_US')
    expect(screen.queryByPlaceholderText(/search keys/i)).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /bucket actions/i }))
    expect(screen.queryByText('Edit bucket…')).not.toBeInTheDocument()
    expect(screen.queryByText('Clear bucket…')).not.toBeInTheDocument()
  })

  it('watches the bucket only after Live is turned on', () => {
    renderPage()
    expect(keys.watchEnabled.every((on) => !on)).toBe(true)

    fireEvent.click(screen.getByRole('switch', { name: /live updates/i }))

    expect(keys.watchEnabled[keys.watchEnabled.length - 1]).toBe(true)
    expect(screen.getByText(/^live$/i)).toBeInTheDocument()
  })

  it('lists the changes and opens a changed key', () => {
    keys.watch.changes = [
      { key: 'beta', operation: 'put', revision: 7, created: 0, value: btoa('second value'), size: 12 },
      { key: 'gone', operation: 'delete', revision: 6, created: 0, value: '', size: 0 },
    ]
    renderPage()
    fireEvent.click(screen.getByRole('switch', { name: /live updates/i }))

    fireEvent.click(screen.getByRole('tab', { name: /changes/i }))
    expect(screen.getByText('delete')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /beta/ }))

    expect(screen.getByLabelText('Key value')).toHaveValue('second value')
  })

  it('says the watch is reconnecting and why', () => {
    keys.watch = { ...keys.watch, status: 'reconnecting', error: 'Failed to fetch' }
    renderPage()

    fireEvent.click(screen.getByRole('switch', { name: /live updates/i }))

    expect(screen.getByText(/reconnecting/i)).toHaveTextContent('Reconnecting… (Failed to fetch)')
  })

  it('says the bucket stream is offline instead of live', () => {
    keys.watch = { ...keys.watch, status: 'offline' }
    renderPage()

    fireEvent.click(screen.getByRole('switch', { name: /live updates/i }))

    expect(screen.queryByText(/^live$/i)).not.toBeInTheDocument()
    expect(screen.getByText(/stream is offline/i)).toBeInTheDocument()
  })

  it('offers a restart when the watch stops', () => {
    keys.watch = { ...keys.watch, status: 'stopped', error: 'connection closed' }
    renderPage()
    fireEvent.click(screen.getByRole('switch', { name: /live updates/i }))

    expect(screen.getByText(/connection closed/i)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /restart/i }))

    expect(keys.watch.restart).toHaveBeenCalled()
  })

  it('keeps the revision an edit started from, and says when the server moved on', async () => {
    mutation.mutateAsync.mockResolvedValue({ revision: 9 })
    const view = render(
      <MemoryRouter initialEntries={['/c/conn-1/kv/CONFIG']}>
        <Routes>
          <Route path="/c/:connectionId/kv/:bucketName" element={<KVStorePage />} />
        </Routes>
      </MemoryRouter>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'alpha' }))
    fireEvent.change(screen.getByLabelText('Key value'), { target: { value: 'my edit' } })

    keys.revisions.alpha = 5
    view.rerender(
      <MemoryRouter initialEntries={['/c/conn-1/kv/CONFIG']}>
        <Routes>
          <Route path="/c/:connectionId/kv/:bucketName" element={<KVStorePage />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(screen.getByText(/changed on the server/i)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Save Value' }))
    await waitFor(() => expect(mutation.mutateAsync).toHaveBeenCalled())
    expect(mutation.mutateAsync.mock.calls[0][0]).toMatchObject({ key: 'alpha', expectedRevision: 1 })
  })

  it('shows why a value could not be read, with a retry and nothing to save', () => {
    keys.keyError = new Error('timed out')
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: 'alpha' }))

    expect(screen.getByRole('alert')).toHaveTextContent('timed out')
    expect(screen.queryByLabelText('Key value')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Save Value' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(keys.refetchKey).toHaveBeenCalled()
  })

  it('says that the value on screen is an old one when the key can no longer be read', () => {
    keys.keyError = new Error('key not found')
    keys.keepsLastValue = true
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: 'alpha' }))

    expect(screen.getByLabelText('Key value')).toHaveValue('first value')
    expect(screen.getByRole('alert')).toHaveTextContent(/value loaded last.*key not found/)
  })

  it('shows a binary value read-only', () => {
    keys.list = { keys: ['blob'], truncated: false }
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: 'blob' }))

    expect(screen.getByTestId('kv-binary-value')).toHaveTextContent(/not UTF-8 text.*read-only/)
    expect(screen.getByText(/08 96 01 ff fe/)).toBeInTheDocument()
    expect(screen.queryByLabelText('Key value')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Save Value' })).not.toBeInTheDocument()
  })

  it('creates a key with a TTL when the bucket allows one', async () => {
    keys.buckets = [{ bucket: 'CONFIG', values: 0, bytes: 0, limit_marker_ttl: 1_000_000_000 }]
    mutation.mutateAsync.mockResolvedValue({ revision: 1 })
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: 'New key' }))
    fireEvent.change(screen.getByPlaceholderText('my.key.name'), { target: { value: 'session.1' } })
    fireEvent.change(screen.getByLabelText(/^ttl$/i), { target: { value: '1m30s' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create Key' }))

    await waitFor(() => expect(mutation.mutateAsync).toHaveBeenCalled())
    expect(mutation.mutateAsync.mock.calls[0][0]).toMatchObject({ key: 'session.1', ttl: 90_000_000_000, createOnly: true })
  })

  it('warns when the TTL is below the bucket marker TTL', () => {
    keys.buckets = [{ bucket: 'CONFIG', values: 0, bytes: 0, history: 5, limit_marker_ttl: 60_000_000_000 }]
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: 'New key' }))
    fireEvent.change(screen.getByLabelText(/^ttl$/i), { target: { value: '5s' } })

    expect(screen.getByText(/marker TTL is 1m; NATS raises shorter key TTLs to it/i)).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText(/^ttl$/i), { target: { value: '5m' } })
    expect(screen.queryByText(/marker TTL is/i)).not.toBeInTheDocument()
  })

  const changed = () =>
    new ConnectError('changed', Code.Aborted, undefined, [{ desc: ErrorInfoSchema, value: { reason: 'NATS_KEY_CHANGED' } }])

  it('deletes the value on the screen only, and asks again when somebody changed it', async () => {
    mutation.mutateAsync.mockRejectedValueOnce(changed()).mockResolvedValue(undefined)
    keys.readKey.mockResolvedValue({ ...entries.alpha, value: btoa('FOREIGN'), revision: 7 })
    renderPage()
    fireEvent.click(screen.getByText('alpha'))
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveTextContent(/Revision 1.*first value/)
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete Key' }))

    await waitFor(() => expect(screen.getByTestId('kv-lost-value')).toHaveTextContent(/Nothing was removed.*Revision 7.*FOREIGN/))
    expect(mutation.mutateAsync).toHaveBeenCalledWith({ key: 'alpha', revision: 1 })
    fireEvent.click(screen.getByRole('button', { name: 'Delete Key' }))
    await waitFor(() => expect(mutation.mutateAsync).toHaveBeenLastCalledWith({ key: 'alpha', revision: 7 }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('reads a key of the list before it asks to purge it', async () => {
    keys.readKey.mockResolvedValue({ ...entries.beta, revision: 12 })
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: 'Purge all revisions of beta' }))
    expect(await screen.findByTestId('kv-lost-value')).toHaveTextContent(/Revision 12.*second value/)
  })

  it('shows a key whose name NATS clients refuse, without writing it', () => {
    keys.list = { keys: ['ключ'], truncated: false }
    entries['ключ'] = { ...entries.alpha, key: 'ключ' }
    renderPage()
    fireEvent.click(screen.getByText('ключ'))
    expect(screen.getByLabelText('Key value')).toHaveValue('first value')
    expect(screen.getByLabelText('Key value')).toHaveAttribute('readonly')
    expect(screen.getByTestId('kv-read-only')).toHaveTextContent('NATS clients refuse a key of this name')
    expect(screen.getByRole('button', { name: 'Delete' })).toBeEnabled()
  })

  it('refuses a TTL it cannot read', () => {
    keys.buckets = [{ bucket: 'CONFIG', values: 0, bytes: 0, limit_marker_ttl: 1_000_000_000 }]
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: 'New key' }))
    fireEvent.change(screen.getByPlaceholderText('my.key.name'), { target: { value: 'session.1' } })
    fireEvent.change(screen.getByLabelText(/^ttl$/i), { target: { value: 'soon' } })

    expect(screen.getByText(/duration like 30s/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Create Key' })).toBeDisabled()
  })

  it('points to the bucket settings when the bucket allows no TTL per key', () => {
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: 'New key' }))

    expect(screen.queryByLabelText(/^ttl$/i)).not.toBeInTheDocument()
    expect(screen.getByText(/key ttl marker/i)).toBeInTheDocument()
  })

  it('warns that saving a key with a TTL drops the TTL', () => {
    keys.list = { keys: ['session', 'alpha'], truncated: false }
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: 'alpha' }))
    expect(screen.queryByText(/stop expiring/i)).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'session' }))
    expect(screen.getByText(/stop expiring/i)).toBeInTheDocument()
  })

  it('shows when a key with a TTL expires', () => {
    keys.list = { keys: ['session'], truncated: false }
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: 'session' }))

    expect(screen.getByText(/expires/i)).toBeInTheDocument()
    expect(screen.getByText(/1m 30s|1m30s|90s/i)).toBeInTheDocument()
  })

  it('sends a wildcard pattern to the server', async () => {
    renderPage()

    fireEvent.change(screen.getByPlaceholderText(/search keys/i), { target: { value: 'orders.*' } })

    await waitFor(() => expect(keys.filters).toContain('orders.*'))
  })

  it('keeps a wildcard that is not a whole token off the server and says how to write it', async () => {
    renderPage()

    fireEvent.change(screen.getByPlaceholderText(/search keys/i), { target: { value: 'ord*' } })

    expect(await screen.findByText(/whole part of the key/i)).toBeInTheDocument()
    expect(keys.filters.every((f) => !f)).toBe(true)
  })

  it('filters loaded keys by plain text without asking the server', async () => {
    renderPage()

    fireEvent.change(screen.getByPlaceholderText(/search keys/i), { target: { value: 'alp' } })

    await waitFor(() => expect(screen.queryByRole('button', { name: 'beta' })).not.toBeInTheDocument())
    expect(screen.getByRole('button', { name: 'alpha' })).toHaveAttribute('title', 'alpha')
    expect(keys.filters.every((f) => !f)).toBe(true)
  })

  it('opens the bucket editor from the bucket menu', async () => {
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: 'Bucket actions' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: /edit bucket/i }))

    expect(await screen.findByText('edit page')).toBeInTheDocument()
  })

  it('clears the bucket after its name is typed, warning that watchers are not told', async () => {
    mutation.mutateAsync.mockResolvedValue(undefined)
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: 'Bucket actions' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: /clear bucket/i }))

    expect(screen.getByText(/watching the bucket are not told/i)).toBeInTheDocument()
    const confirm = screen.getByRole('button', { name: 'Clear KV Store' })
    expect(confirm).toBeDisabled()
    fireEvent.change(screen.getByPlaceholderText('CONFIG'), { target: { value: 'CONFIG' } })
    fireEvent.click(confirm)

    await waitFor(() => expect(mutation.mutateAsync).toHaveBeenCalledWith('CONFIG'))
  })

  it('says when the server cut the list at the limit', () => {
    keys.list = { keys: ['alpha', 'beta'], truncated: true }

    renderPage()

    expect(screen.getByText(/first 2 keys/i)).toBeInTheDocument()
    expect(screen.getByText(/narrow/i)).toBeInTheDocument()
  })

  it('marks the count partial and says the text filter only covers loaded keys when truncated', () => {
    keys.list = { keys: ['alpha', 'beta'], truncated: true }

    renderPage()

    expect(screen.getByText('2 keys loaded')).toBeInTheDocument()
    fireEvent.change(screen.getByPlaceholderText(/search keys/i), { target: { value: 'zeta' } })
    return waitFor(() => {
      expect(screen.getByText(/only searched the 2 loaded keys/i)).toBeInTheDocument()
      expect(screen.getByText(/no keys match your search among the loaded keys/i)).toBeInTheDocument()
    })
  })

  it('looks up the typed key on the server when the list is truncated and shows it when it exists', async () => {
    keys.list = { keys: ['alpha', 'beta'], truncated: true }
    keys.lookups = { 'user.eu.319536': ['user.eu.319536'] }
    entries['user.eu.319536'] = { key: 'user.eu.319536', value: btoa('v'), revision: 9, created: 0, operation: 'PUT' }

    renderPage()
    fireEvent.change(screen.getByPlaceholderText(/search keys/i), { target: { value: 'user.eu.319536' } })

    expect(await screen.findByRole('button', { name: 'user.eu.319536' })).toBeInTheDocument()
    expect(keys.lookupFilters).toContain('user.eu.319536')
  })

  it('does not look keys up on the server when the list is complete', async () => {
    renderPage()
    fireEvent.change(screen.getByPlaceholderText(/search keys/i), { target: { value: 'alpha' } })

    await screen.findByRole('button', { name: 'alpha' })
    expect(keys.lookupFilters).toEqual([])
  })

  it('shows each picked key with its own value, also one already loaded before', () => {
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: 'alpha' }))
    expect(screen.getByLabelText('Key value')).toHaveValue('first value')

    fireEvent.click(screen.getByRole('button', { name: 'beta' }))

    expect(screen.getByLabelText('Key value')).toHaveValue('second value')
  })

  it('keeps text typed while a save runs, as an edit of the revision just written', async () => {
    let finish: (result: { revision: number }) => void = () => undefined
    mutation.mutateAsync.mockReturnValueOnce(new Promise((resolve) => (finish = resolve))).mockResolvedValue({ revision: 11 })
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: 'alpha' }))
    fireEvent.change(screen.getByLabelText('Key value'), { target: { value: 'A' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save Value' }))
    fireEvent.change(screen.getByLabelText('Key value'), { target: { value: 'B' } })
    await act(async () => finish({ revision: 10 }))

    expect(screen.getByLabelText('Key value')).toHaveValue('B')
    expect(screen.queryByText(/changed on the server/i)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Save Value' }))
    await waitFor(() => expect(mutation.mutateAsync).toHaveBeenCalledTimes(2))
    expect(mutation.mutateAsync.mock.calls[1][0]).toMatchObject({ key: 'alpha', value: 'B', expectedRevision: 10 })
    await waitFor(() => expect(screen.getByLabelText('Key value')).toHaveValue('first value'))
  })

  it('turns a value typed while a key is created into an edit of that key', async () => {
    let finish: (result: { revision: number }) => void = () => undefined
    mutation.mutateAsync.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)))
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: 'New key' }))
    fireEvent.change(screen.getByLabelText('Key Name'), { target: { value: 'beta' } })
    fireEvent.change(screen.getByLabelText('Value'), { target: { value: 'A' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create Key' }))
    fireEvent.change(screen.getByLabelText('Value'), { target: { value: 'AB' } })
    await act(async () => finish({ revision: 12 }))

    expect(screen.getByLabelText('Key value')).toHaveValue('AB')
    expect(screen.queryByText('Create New Key')).toBeNull()
  })

  it('shows a value it cannot keep whole read-only and says why', () => {
    keys.list = { keys: ['proto'], truncated: false }
    keys.target = { messageType: 'shop.Order', sourceId: 'src-1', pattern: '$KV.CONFIG.>' }
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: 'proto' }))

    expect(screen.getByTestId('kv-read-only')).toHaveTextContent('1 field the schema does not know')
    expect(screen.getByLabelText('Key value')).toHaveAttribute('readonly')
    expect(screen.getByRole('button', { name: 'Save Value' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Delete' })).toBeEnabled()
  })

  it('does not save while it does not know the subject mappings', () => {
    keys.lookup = 'failed'
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: 'alpha' }))
    fireEvent.change(screen.getByLabelText('Key value'), { target: { value: 'A' } })
    expect(screen.getByRole('button', { name: 'Save Value' })).toBeDisabled()
    expect(screen.getByTestId('mapping-lookup-failed')).toBeInTheDocument()
  })
})
