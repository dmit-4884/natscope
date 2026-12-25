import { describe, it, expect, vi, beforeEach } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { Code, ConnectError } from '@connectrpc/connect'
import { AuthMethod } from '@/gen/types/nats/nats_connection_pb'
import { render, screen, fireEvent, waitFor } from '@/test/utils'
import * as connectionsApi from '@/api/connections'
import ConnectionEditPage from './ConnectionEditPage'

const connectionMoved = vi.hoisted(() => vi.fn())
vi.mock('@/contexts/connection', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/contexts/connection')>()),
  connectionMoved,
}))

vi.mock('@/api/connections', async (importOriginal) => ({
  ...(await importOriginal<typeof connectionsApi>()),
  getConnections: vi.fn(),
  testConnection: vi.fn(),
  updateConnection: vi.fn(),
  createConnection: vi.fn(),
}))

const api = vi.mocked(connectionsApi)
const scrolledTo = vi.fn()
Element.prototype.scrollIntoView = function (this: Element) {
  scrolledTo(this)
}

describe('ConnectionEditPage — Test', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    api.getConnections.mockResolvedValue([])
  })

  it('shows an invalid JetStream target at its field instead of sending the test', async () => {
    render(
      <MemoryRouter>
        <ConnectionEditPage mode="create" />
      </MemoryRouter>,
    )

    fireEvent.change(screen.getByLabelText('Server URL 1'), { target: { value: 'nats://localhost:4222' } })
    fireEvent.change(screen.getByLabelText('JetStream domain'), { target: { value: 'hub' } })
    fireEvent.change(screen.getByLabelText('JetStream API prefix'), { target: { value: 'JS.orders.API' } })
    fireEvent.click(screen.getByRole('button', { name: 'Test' }))

    expect(await screen.findByText('Set a JetStream domain or an API prefix, not both')).toBeInTheDocument()
    expect(api.testConnection).not.toHaveBeenCalled()
  })
})

describe('ConnectionEditPage — Test of a saved connection', () => {
  const saved: connectionsApi.SavedConnection = {
    id: 'conn-1',
    name: 'prod',
    urls: ['nats://saved:4222'],
    readOnly: false,
    createdAt: 0,
    updatedAt: 0,
  }

  beforeEach(() => {
    vi.clearAllMocks()
    api.getConnections.mockResolvedValue([saved])
    api.testConnection.mockResolvedValue({ success: true, checks: [], servers: [] } as unknown as Awaited<ReturnType<typeof api.testConnection>>)
  })

  function renderEdit() {
    render(
      <MemoryRouter initialEntries={['/settings/connections/conn-1/edit']}>
        <Routes>
          <Route path="/settings/connections/:id/edit" element={<ConnectionEditPage mode="edit" />} />
        </Routes>
      </MemoryRouter>,
    )
  }

  it('tests what the form holds, with the stored password for a blank one', async () => {
    api.getConnections.mockResolvedValue([
      { ...saved, auth: { method: 'userpass', username: 'app', hasPassword: true, hasToken: false, hasNkeySeed: false, hasCredentials: false, hasJwt: false } },
    ])
    renderEdit()
    fireEvent.change(await screen.findByDisplayValue('app'), { target: { value: 'ops' } })
    fireEvent.change(screen.getByLabelText('Connect timeout'), { target: { value: '30s' } })
    fireEvent.click(screen.getByRole('button', { name: 'Test' }))

    expect(await screen.findByText('Success')).toBeInTheDocument()
    const sent = api.testConnection.mock.lastCall![0]
    expect(sent).toMatchObject({ urls: ['nats://saved:4222'], connectionId: 'conn-1', auth: { username: 'ops' } })
    expect(sent.auth?.password).toBeUndefined()
    expect(sent.connection?.connectTimeout?.seconds).toBe(30n)
  })

  it('shows why the stored password does not go to another server', async () => {
    api.testConnection.mockRejectedValue(new ConnectError('the stored credentials go to the saved servers only', Code.InvalidArgument))
    renderEdit()
    fireEvent.change(await screen.findByDisplayValue('nats://saved:4222'), { target: { value: 'nats://edited:4222' } })
    fireEvent.click(screen.getByRole('button', { name: 'Test' }))

    expect(await screen.findByText(/stored credentials go to the saved servers only/)).toBeInTheDocument()
    expect(api.testConnection.mock.lastCall![0].urls).toEqual(['nats://edited:4222'])
  })
})

describe('ConnectionEditPage: a new connection', () => {
  const created: connectionsApi.SavedConnection = { id: 'new', name: 'nats://a:4222', urls: ['nats://a:4222'], readOnly: false, createdAt: 0, updatedAt: 0 }
  const answer = (success: boolean, error?: string) =>
    api.testConnection.mockResolvedValue({ success, error, checks: [], servers: [] } as unknown as connectionsApi.TestConnectionResponse)

  beforeEach(() => {
    vi.clearAllMocks()
    api.getConnections.mockResolvedValue([])
    api.createConnection.mockResolvedValue(created)
    answer(true)
  })

  function renderNew(state?: object) {
    render(
      <MemoryRouter initialEntries={[{ pathname: '/settings/connections/new', state }]}>
        <Routes>
          <Route path="/" element={<p>start screen</p>} />
          <Route path="/settings/connections" element={<p>list</p>} />
          <Route path="/settings/connections/new" element={<ConnectionEditPage mode="create" />} />
          <Route path="/c/new/streams" element={<p>streams</p>} />
        </Routes>
      </MemoryRouter>,
    )
    fireEvent.change(screen.getByLabelText('Server URL 1'), { target: { value: 'nats://a:4222' } })
  }
  const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }))

  it('takes the name of its server unless it gets one', async () => {
    renderNew()
    expect(screen.getByLabelText('Name')).toHaveAttribute('placeholder', 'nats://a:4222')
    press('Create connection')

    expect(await screen.findByText('list')).toBeInTheDocument()
    expect(api.createConnection.mock.lastCall![0]).toMatchObject({ name: 'nats://a:4222', urls: ['nats://a:4222'] })
    expect(api.testConnection).not.toHaveBeenCalled()
  })

  it('does not save a chosen login without its value', async () => {
    renderNew()
    press('NKey')
    press('Create connection')

    expect(await screen.findByText(/Paste the seed/)).toBeInTheDocument()
    expect(api.createConnection).not.toHaveBeenCalled()
  })

  it('checks the connection and opens it when it comes from the start screen', async () => {
    renderNew({ opens: true })
    press('Connect')

    expect(await screen.findByText('streams')).toBeInTheDocument()
    expect(api.testConnection).toHaveBeenCalledTimes(1)
  })

  it('saves a server that does not answer only when asked to', async () => {
    answer(false, '[unavailable] Cannot connect to 127.0.0.1:4: connection refused')
    renderNew({ opens: true })
    press('Connect')

    expect((await screen.findAllByText(/^Cannot connect to 127\.0\.0\.1:4/))[0]).toBeInTheDocument()
    expect(api.createConnection).not.toHaveBeenCalled()

    press('Save and open it anyway')
    expect(await screen.findByText('streams')).toBeInTheDocument()
  })

  it('goes back to where it was opened from', async () => {
    renderNew({ opens: true })
    fireEvent.change(screen.getByLabelText('Server URL 1'), { target: { value: '' } })
    press('Back')
    expect(await screen.findByText('start screen')).toBeInTheDocument()
  })

  it('shows a malformed server at its field and sends nothing', async () => {
    renderNew()
    fireEvent.change(screen.getByLabelText('Server URL 1'), { target: { value: 'http://localhost' } })
    press('Test')
    expect(await screen.findByLabelText('Server URL 1')).toBeInvalid()
    expect(screen.getByLabelText('Server URL 1')).toHaveFocus()
    expect(scrolledTo).toHaveBeenLastCalledWith(screen.getByLabelText('Server URL 1'))
    expect(api.testConnection).not.toHaveBeenCalled()
  })

  it('clears the refusal of the server once the form is sent again', async () => {
    api.createConnection.mockRejectedValueOnce(new ConnectError('connection name already in use', Code.AlreadyExists))
    renderNew()
    press('Create connection')
    expect(await screen.findByText('Connection name already in use')).toBeInTheDocument()

    press('Create connection')
    expect(await screen.findByText('list')).toBeInTheDocument()
  })
})

describe('ConnectionEditPage: Save of a connection with stored secrets', () => {
  const saved: connectionsApi.SavedConnection = {
    id: 'conn-1',
    name: 'prod',
    description: 'main cluster',
    urls: ['nats://saved:4222'],
    auth: { method: 'userpass', username: 'app', hasPassword: true, hasToken: false, hasNkeySeed: false, hasCredentials: false, hasJwt: false },
    tls: { caCert: 'CA', clientCert: 'CERT', hasClientKey: true, skipVerify: false, tlsFirst: false },
    readOnly: false,
    createdAt: 0,
    updatedAt: 0,
  }

  beforeEach(() => {
    vi.clearAllMocks()
    api.getConnections.mockResolvedValue([saved])
    api.updateConnection.mockResolvedValue(saved)
  })

  async function saveAfter(edit: () => void) {
    render(
      <MemoryRouter initialEntries={['/settings/connections/conn-1/edit']}>
        <Routes>
          <Route path="/settings/connections/:id/edit" element={<ConnectionEditPage mode="edit" />} />
          <Route path="/settings/connections" element={<p>saved</p>} />
        </Routes>
      </MemoryRouter>,
    )
    await screen.findByDisplayValue('nats://saved:4222')
    edit()
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(api.updateConnection).toHaveBeenCalled())
    return api.updateConnection.mock.calls[0][1]
  }

  it('sends only what the user changed, so an edit made elsewhere stays', async () => {
    const sent = await saveAfter(() => fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'renamed' } }))

    expect(sent).toEqual({ name: 'renamed' })
  })

  it('leaves the blank password out of a changed login, so the stored one stays', async () => {
    const sent = await saveAfter(() => fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'ops' } }))

    expect(Object.keys(sent)).toEqual(['auth'])
    expect(sent.auth).toMatchObject({ method: AuthMethod.USER_PASSWORD, username: 'ops' })
    expect(sent.auth?.password).toBeUndefined()
  })

  it('leaves the blank client key out of changed TLS settings, so the stored one stays', async () => {
    const sent = await saveAfter(() => fireEvent.change(screen.getByDisplayValue('CA'), { target: { value: 'CA2' } }))

    expect(Object.keys(sent)).toEqual(['tls'])
    expect(sent.tls).toMatchObject({ caCert: 'CA2', clientCert: 'CERT' })
    expect(sent.tls?.clientKey).toBeUndefined()
  })

  it('clears the description', async () => {
    const sent = await saveAfter(() => fireEvent.change(screen.getByDisplayValue('main cluster'), { target: { value: '' } }))

    expect(sent).toEqual({ description: '' })
  })

  it('forgets what was read through a connection that may reach another account', async () => {
    await saveAfter(() => fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'other-account' } }))
    await waitFor(() => expect(connectionMoved).toHaveBeenCalledWith(expect.anything(), 'conn-1'))
  })

  it.each([
    ['name', 'Name', 'x'],
    ['connect timeout', 'Connect timeout', '30s'],
    ['inbox prefix', 'Inbox prefix', '_INBOX_app'],
  ])('keeps it when only the %s changed', async (_, field, value) => {
    await saveAfter(() => fireEvent.change(screen.getByLabelText(field), { target: { value } }))
    await screen.findByText('saved')
    expect(connectionMoved).not.toHaveBeenCalled()
  })

  it('sends method none when the authentication is removed', async () => {
    const sent = await saveAfter(() => fireEvent.click(screen.getByRole('button', { name: 'None' })))

    expect(sent.auth?.method).toBe(AuthMethod.UNSPECIFIED)
  })

  it('sends an empty TLS object when TLS is removed', async () => {
    const sent = await saveAfter(() => fireEvent.click(screen.getByRole('button', { name: 'Remove' })))

    expect(sent.tls).toBeDefined()
    expect(sent.tls).toMatchObject({ skipVerify: false, tlsFirst: false })
    expect(sent.tls?.caCert).toBeUndefined()
    expect(sent.tls?.clientCert).toBeUndefined()
  })
})

describe('ConnectionEditPage: another server for a connection with stored secrets', () => {
  const saved: connectionsApi.SavedConnection = {
    id: 'conn-1',
    name: 'prod',
    urls: ['nats://saved:4222', 'nats://second:4222'],
    auth: { method: 'credentials', hasPassword: false, hasToken: false, hasNkeySeed: false, hasCredentials: true, hasJwt: false },
    tls: { clientCert: 'CERT', hasClientKey: true, skipVerify: false, tlsFirst: false },
    readOnly: false,
    createdAt: 0,
    updatedAt: 0,
  }
  const save = () => screen.getByRole('button', { name: 'Save changes' })
  const notes = () => screen.queryAllByTestId('secret-moved').map((note) => note.textContent)
  const type = (field: string, value: string) => fireEvent.change(screen.getByLabelText(field), { target: { value } })

  async function open(connection: connectionsApi.SavedConnection = saved) {
    vi.clearAllMocks()
    api.getConnections.mockResolvedValue([connection])
    api.updateConnection.mockResolvedValue(connection)
    render(
      <MemoryRouter initialEntries={['/settings/connections/conn-1/edit']}>
        <Routes>
          <Route path="/settings/connections/:id/edit" element={<ConnectionEditPage mode="edit" />} />
          <Route path="/settings/connections" element={<p>list</p>} />
        </Routes>
      </MemoryRouter>,
    )
    await screen.findByDisplayValue('nats://saved:4222')
  }

  it('asks for each secret as soon as the address is new, and saves once they are entered', async () => {
    await open()
    expect(notes()).toEqual([])

    type('Server URL 1', 'nats://other:4222')
    expect(notes()).toEqual([
      'Natscope sends the saved .creds file to the saved servers only. Enter it again to use nats://other:4222.',
      'Natscope sends the saved client key to the saved servers only. Enter it again to use nats://other:4222.',
    ])
    expect(screen.getByText('Enter the .creds file and the client key again to save another server')).toBeInTheDocument()
    expect(save()).toBeDisabled()

    type('Credentials file contents', 'typed creds')
    expect(screen.getByText('Enter the client key again to save another server')).toBeInTheDocument()
    expect(save()).toBeDisabled()

    type('Client key', 'typed key')
    expect(notes()).toEqual([])
    fireEvent.click(save())
    await screen.findByText('list')
    const sent = api.updateConnection.mock.lastCall![1]
    expect(sent).toMatchObject({ urls: ['nats://other:4222', 'nats://second:4222'], auth: { credentials: 'typed creds' }, tls: { clientKey: 'typed key' } })
  })

  it('asks for nothing once the secrets are removed', async () => {
    await open()
    type('Server URL 1', 'nats://other:4222')
    fireEvent.click(screen.getByRole('button', { name: 'None' }))
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))

    expect(notes()).toEqual([])
    expect(save()).toBeEnabled()
  })

  it.each([
    ['a server is removed', () => fireEvent.click(screen.getByRole('button', { name: 'Remove server URL 1' }))],
    ['the servers change places', () => {
      type('Server URL 1', 'nats://second:4222')
      type('Server URL 2', 'nats://saved:4222')
    }],
    ['the same server is written with TLS', () => type('Server URL 1', 'tls://saved')],
    ['the name changes', () => type('Name', 'renamed')],
  ])('asks for nothing when %s', async (_, edit) => {
    await open()
    edit()

    expect(notes()).toEqual([])
    expect(save()).toBeEnabled()
  })

  it('saves a connection whose WebSocket address has a path', async () => {
    await open({ ...saved, urls: ['nats://saved:4222', 'wss://proxy/nats'] })
    type('Name', 'renamed')
    fireEvent.click(save())

    await screen.findByText('list')
    expect(api.updateConnection.mock.lastCall![1]).toEqual({ name: 'renamed' })
  })

  it('keeps a JWT and its seed when only the name changes, and asks for the login on another server', async () => {
    await open({ ...saved, auth: { ...saved.auth!, hasCredentials: false, hasNkeySeed: true, hasJwt: true }, tls: undefined })
    type('Server URL 1', 'nats://other:4222')
    expect(notes()).toHaveLength(1)
    expect(save()).toBeDisabled()

    type('Server URL 1', 'nats://saved:4222')
    type('Name', 'renamed')
    fireEvent.click(save())
    await screen.findByText('list')
    expect(api.updateConnection.mock.lastCall![1]).toEqual({ name: 'renamed' })
  })

  it('asks for lost secrets too, as their vault may come back', async () => {
    await open({
      ...saved,
      auth: { ...saved.auth!, method: 'userpass', username: 'ann', hasCredentials: false },
      tls: { ...saved.tls!, hasClientKey: false },
      secretsMissing: true,
    })
    type('Server URL 1', 'nats://other:4222')

    expect(notes()).toHaveLength(2)
    expect(save()).toBeDisabled()
  })

  it('takes a login typed into the address', async () => {
    await open({ ...saved, tls: undefined })
    type('Server URL 1', 'nats://ann:typed@other:4222')

    expect(notes()).toEqual([])
    expect(save()).toBeEnabled()
  })

  it('asks for nothing when no secret is stored', async () => {
    await open({ ...saved, auth: undefined, tls: undefined })
    type('Server URL 1', 'nats://other:4222')

    expect(notes()).toEqual([])
    expect(save()).toBeEnabled()
  })
})

describe('ConnectionEditPage: a list that did not load', () => {
  it('says so and loads it again on request', async () => {
    vi.clearAllMocks()
    api.getConnections.mockRejectedValueOnce(new Error('backend is down'))
    render(
      <MemoryRouter initialEntries={['/settings/connections/conn-1/edit']}>
        <Routes>
          <Route path="/settings/connections/:id/edit" element={<ConnectionEditPage mode="edit" />} />
        </Routes>
      </MemoryRouter>,
    )
    expect(await screen.findByRole('alert')).toHaveTextContent('backend is down')

    api.getConnections.mockResolvedValue([
      { id: 'conn-1', name: 'prod', urls: ['nats://saved:4222'], readOnly: false, createdAt: 0, updatedAt: 0 },
    ])
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByDisplayValue('nats://saved:4222')).toBeInTheDocument()
  })
})
