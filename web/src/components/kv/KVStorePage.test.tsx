import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { Code, ConnectError } from '@connectrpc/connect'
import { ErrorInfoSchema } from '@/gen/google/rpc/error_details_pb'
import { act, fireEvent, render, screen, waitFor, within } from '@/test/utils'
import type { KVDecodedValue, KVEntry, KVKeysQuery, KVOperation } from '@/types/management'
import KVStorePage from './KVStorePage'

const keys = vi.hoisted(() => ({
  names: ['alpha', 'beta'] as Array<string | { name: string; operation: KVOperation }>,
  total: undefined as number | undefined,
  incomplete: false,
  listError: null as Error | null,
  queries: [] as Array<KVKeysQuery | null>,
  bucket: { bucket: 'CONFIG', values: 2, bytes: 10, history: 5 } as Record<string, unknown> | undefined,
  bucketError: null as Error | null,
  history: undefined as KVEntry[] | undefined,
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
  useKVBucket: () => ({ data: keys.bucket, error: keys.bucketError, isLoading: false }),
  useKVKeys: (_conn: string, _bucket: string, query: KVKeysQuery | null) => {
    keys.queries.push(query)
    const shared = { error: keys.listError, refetch: vi.fn(), isPlaceholderData: false }
    if (!query || keys.listError) return { ...shared, data: undefined }
    const listed = keys.names
      .map((key) => (typeof key === 'string' ? { name: key, operation: 'put' } : key))
      .filter((key) => key.name.includes(query.contains) && (query.deleted || key.operation === 'put'))
    return { ...shared, data: { keys: listed, total: keys.total ?? listed.length, incomplete: keys.incomplete } }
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
  useKVKeyHistory: () => ({ data: keys.history, isFetching: false, error: null, refetch: vi.fn() }),
  useSaveKVKey: () => mutation,
  useDeleteKVKey: () => mutation,
  usePurgeKVKey: () => mutation,
  useDeleteKVBucket: () => mutation,
  usePurgeKVBucket: () => mutation,
}))

vi.mock('./useKVProtoTarget', () => ({
  useKVProtoTarget: () => ({ target: keys.target, lookup: keys.lookup, lookupError: null, retryLookup: vi.fn() }),
}))

function Address() {
  return <output data-testid="address">{useLocation().search}</output>
}

function renderPage(query = '') {
  render(
    <MemoryRouter initialEntries={[`/c/conn-1/kv/CONFIG${query}`]}>
      <Address />
      <Routes>
        <Route path="/c/:connectionId/kv/:bucketName" element={<KVStorePage />} />
        <Route path="/c/:connectionId/kv/:bucketName/edit" element={<p>edit page</p>} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('KVStorePage', () => {
  beforeEach(() => {
    keys.names = ['alpha', 'beta']
    keys.total = undefined
    keys.incomplete = false
    keys.listError = null
    keys.queries = []
    keys.bucket = { bucket: 'CONFIG', values: 2, bytes: 10, history: 5 }
    keys.bucketError = null
    keys.history = undefined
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
    keys.bucket = { bucket: 'CONFIG', values: 190, bytes: 1, mirror_of: 'CONFIG_US' }

    renderPage()

    expect(screen.getByRole('link', { name: 'CONFIG_US' })).toHaveAttribute('href', '/c/conn-1/kv/CONFIG_US')
    expect(screen.queryByLabelText('Search keys')).not.toBeInTheDocument()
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
    keys.names = ['blob']
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: 'blob' }))

    expect(screen.getByTestId('kv-binary-value')).toHaveTextContent(/not UTF-8 text.*read-only/)
    expect(screen.getByText(/08 96 01 ff fe/)).toBeInTheDocument()
    expect(screen.queryByLabelText('Key value')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Save Value' })).not.toBeInTheDocument()
  })

  it('creates a key with a TTL when the bucket allows one', async () => {
    keys.bucket = { bucket: 'CONFIG', values: 0, bytes: 0, limit_marker_ttl: 1_000_000_000 }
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
    keys.bucket = { bucket: 'CONFIG', values: 0, bytes: 0, history: 5, limit_marker_ttl: 60_000_000_000 }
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
    fireEvent.click(screen.getByRole('button', { name: 'Purge key beta' }))
    expect(await screen.findByTestId('kv-lost-value')).toHaveTextContent(/Revision 12.*second value/)
  })

  it('shows a key whose name NATS clients refuse, without writing it', () => {
    keys.names = ['ключ']
    entries['ключ'] = { ...entries.alpha, key: 'ключ' }
    renderPage()
    fireEvent.click(screen.getByText('ключ'))
    expect(screen.getByLabelText('Key value')).toHaveValue('first value')
    expect(screen.getByLabelText('Key value')).toHaveAttribute('readonly')
    expect(screen.getByTestId('kv-read-only')).toHaveTextContent('NATS clients refuse a key of this name')
    expect(screen.getByRole('button', { name: 'Delete' })).toBeEnabled()
  })

  it('refuses a TTL it cannot read', () => {
    keys.bucket = { bucket: 'CONFIG', values: 0, bytes: 0, limit_marker_ttl: 1_000_000_000 }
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
    keys.names = ['session', 'alpha']
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: 'alpha' }))
    expect(screen.queryByText(/stop expiring/i)).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'session' }))
    expect(screen.getByText(/stop expiring/i)).toBeInTheDocument()
  })

  it('shows when a key with a TTL expires', () => {
    keys.names = ['session']
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: 'session' }))

    expect(screen.getByText(/expires/i)).toBeInTheDocument()
    expect(screen.getByText(/1m 30s|1m30s|90s/i)).toBeInTheDocument()
  })

  const lastQuery = () => keys.queries[keys.queries.length - 1]
  const search = (text: string) => fireEvent.change(screen.getByLabelText('Search keys'), { target: { value: text } })

  it('lets NATS apply a pattern, and looks for any other text in all names', async () => {
    renderPage()
    search('orders.*')
    await waitFor(() => expect(lastQuery()).toMatchObject({ filter: 'orders.*', contains: '' }))
    search('s.12')
    await waitFor(() => expect(lastQuery()).toMatchObject({ filter: '', contains: 's.12' }))
    expect(screen.getByTestId('address')).toHaveTextContent('?q=s.12')
  })

  it('asks nothing for a pattern NATS does not know, and says how to write it', async () => {
    renderPage()
    search('ord*')
    expect(await screen.findByText(/whole part of the key/)).toHaveTextContent('To search for a part of a name, leave them out')
    expect(lastQuery()).toBeNull()
    expect(screen.queryByText(/^\d+ keys?$/)).not.toBeInTheDocument()
  })

  it('grows a cut list until every key is in it', () => {
    keys.total = 1500
    renderPage()
    expect(screen.getByTestId('kv-key-count')).toHaveTextContent('2 of 1,500 keys')
    fireEvent.click(screen.getByRole('button', { name: 'Load more keys' }))
    expect(lastQuery()?.limit).toBe(2000)
  })

  it('says when other keys may match too', () => {
    keys.incomplete = true
    renderPage()
    expect(screen.getByTestId('kv-keys-incomplete')).toHaveTextContent('too many keys to read them all')
  })

  it('does not pass an unknown number of keys off as none', () => {
    keys.listError = new Error('The connection to NATS is down')
    keys.bucket = undefined
    keys.bucketError = new Error('down')
    renderPage()
    expect(screen.getByTestId('kv-key-count')).toBeEmptyDOMElement()
    expect(screen.getByText('The connection to NATS is down')).toBeInTheDocument()
  })

  it('opens the key, the search and the deleted keys its address names', () => {
    keys.names = ['alpha', 'beta', { name: 'beta.old', operation: 'delete' }]
    renderPage('?key=beta&q=beta&deleted=1')
    expect(screen.getByLabelText('Key value')).toHaveValue('second value')
    expect(screen.getByLabelText('Search keys')).toHaveValue('beta')
    expect(lastQuery()).toMatchObject({ contains: 'beta', deleted: true })
    expect(screen.getByText('deleted')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('switch', { name: 'Show deleted keys' }))
    expect(screen.getByTestId('address')).toHaveTextContent('?key=beta&q=beta')
    expect(screen.queryByText('beta.old')).not.toBeInTheDocument()
  })

  const notFound = (reason: string) => new ConnectError('gone', Code.NotFound, undefined, [{ desc: ErrorInfoSchema, value: { reason } }])

  it.each([
    [undefined, 'KV bucket "CONFIG" not found'],
    [{ bucket: 'CONFIG', values: 2, bytes: 10 }, 'This KV bucket was deleted'],
  ])('offers nothing to do with a bucket that is not there (seen: %j)', (seen, title) => {
    keys.bucket = seen
    keys.bucketError = notFound('NATS_BUCKET_NOT_FOUND')
    renderPage()
    expect(screen.getByText(title)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Back to KV buckets' })).toHaveAttribute('href', '/c/conn-1/kv')
    expect(screen.queryByRole('button', { name: /key|bucket actions/i })).not.toBeInTheDocument()
  })

  it('shows what is left of a deleted key and brings a value back as it was', async () => {
    mutation.mutateAsync.mockResolvedValue({ revision: 10 })
    keys.keyError = notFound('NATS_KEY_NOT_FOUND')
    keys.history = [
      { ...entries.blob, bucket: 'CONFIG', operation: 'put' } as KVEntry,
      { ...entries.blob, bucket: 'CONFIG', operation: 'delete', value: '', revision: 9 } as KVEntry,
    ]
    renderPage('?key=blob')
    expect(screen.getByTestId('kv-key-gone')).toHaveTextContent('still has its earlier values')
    expect(screen.getByText(/^Binary, 5 B: 08 96 01 ff fe$/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Restore revision 4' }))
    await waitFor(() => expect(mutation.mutateAsync).toHaveBeenCalledWith({ key: 'blob', value: new Uint8Array([8, 0x96, 1, 0xff, 0xfe]), expectedRevision: 9 }))
  })

  it('keeps the text of an edit whose key is gone, and creates the key again', async () => {
    mutation.mutateAsync.mockResolvedValue({ revision: 12 })
    renderPage('?key=alpha')
    fireEvent.change(screen.getByLabelText('Key value'), { target: { value: 'mine' } })
    keys.keyError = notFound('NATS_KEY_NOT_FOUND')
    search('x')
    expect(await screen.findByText(/no longer in the bucket/)).toBeInTheDocument()
    expect(screen.getByLabelText('Key value')).toHaveValue('mine')
    fireEvent.click(screen.getByRole('button', { name: 'Create Key' }))
    await waitFor(() => expect(mutation.mutateAsync).toHaveBeenCalledWith({ key: 'alpha', value: 'mine', createOnly: true }))
  })

  it('saves the line breaks a textarea does not show', async () => {
    mutation.mutateAsync.mockResolvedValue({ revision: 9 })
    entries.crlf = { key: 'crlf', value: btoa('one\r\ntwo\r\n'), revision: 8, created: 0, operation: 'put' }
    renderPage('?key=crlf')
    expect(screen.getByTestId('kv-line-breaks')).toHaveTextContent('Windows line breaks (CRLF)')
    fireEvent.change(screen.getByLabelText('Key value'), { target: { value: 'one\ntwo\nthree' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save Value' }))
    await waitFor(() => expect(mutation.mutateAsync).toHaveBeenCalledWith({ key: 'crlf', value: 'one\r\ntwo\r\nthree', expectedRevision: 8 }))
  })

  it('takes an edit for saved once the server holds its text', async () => {
    renderPage('?key=alpha')
    fireEvent.change(screen.getByLabelText('Key value'), { target: { value: 'my text' } })
    entries.alpha = { ...entries.alpha, value: btoa('my text') }
    keys.revisions.alpha = 28
    search('x')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save Value' })).toBeDisabled())
    expect(screen.queryByText(/changed on the server/)).not.toBeInTheDocument()
    entries.alpha = { ...entries.alpha, value: btoa('first value') }
  })

  it.each([
    [1, 'its value cannot be restored'],
    [5, 'you can restore the value from there'],
  ])('says what a delete leaves in a bucket with a history of %i', async (history, text) => {
    keys.bucket = { bucket: 'CONFIG', values: 2, bytes: 10, history }
    renderPage('?key=alpha')
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    expect(await screen.findByRole('dialog')).toHaveTextContent(text)
  })

  it('says that a purge removes the key itself', async () => {
    renderPage('?key=alpha')
    fireEvent.click(screen.getByRole('button', { name: 'Purge' }))
    expect(await screen.findByRole('dialog')).toHaveTextContent(/removes the key alpha for good: its current value and every older revision.*use Delete/)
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
    keys.names = ['proto']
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
