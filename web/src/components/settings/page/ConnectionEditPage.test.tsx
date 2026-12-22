import { describe, it, expect, vi, beforeEach } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { AuthMethod } from '@/gen/types/nats/nats_connection_pb'
import { render, screen, fireEvent, waitFor } from '@/test/utils'
import * as connectionsApi from '@/api/connections'
import { setActiveConnectionId } from '@/contexts/connection'
import ConnectionEditPage from './ConnectionEditPage'

const session = vi.hoisted(() => ({ forgetConnectionData: vi.fn(), endSession: vi.fn() }))
vi.mock('@/stores/session', () => session)

vi.mock('@/api/connections', async (importOriginal) => ({
  ...(await importOriginal<typeof connectionsApi>()),
  getConnections: vi.fn(),
  testConnection: vi.fn(),
  updateConnection: vi.fn(),
}))

const api = vi.mocked(connectionsApi)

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
    api.testConnection.mockResolvedValue({ success: true, checks: [] } as unknown as Awaited<ReturnType<typeof api.testConnection>>)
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

  it('says the test used the saved servers when they were edited', async () => {
    renderEdit()
    const url = await screen.findByDisplayValue('nats://saved:4222')

    fireEvent.change(url, { target: { value: 'nats://edited:4222' } })
    fireEvent.click(screen.getByRole('button', { name: 'Test' }))

    expect(await screen.findByText(/used the saved servers, credentials and TLS settings/)).toBeInTheDocument()
  })

  it('says nothing of the kind when only other settings changed', async () => {
    renderEdit()
    await screen.findByDisplayValue('nats://saved:4222')

    fireEvent.change(screen.getByLabelText('JetStream domain'), { target: { value: 'hub' } })
    fireEvent.click(screen.getByRole('button', { name: 'Test' }))

    expect(await screen.findByText('Success')).toBeInTheDocument()
    expect(screen.queryByText(/used the saved servers/)).not.toBeInTheDocument()
  })
})

describe('ConnectionEditPage: Save of a connection with stored secrets', () => {
  const saved: connectionsApi.SavedConnection = {
    id: 'conn-1',
    name: 'prod',
    description: 'main cluster',
    urls: ['nats://saved:4222'],
    auth: { method: 'userpass', username: 'app', hasPassword: true, hasToken: false, hasNkeySeed: false, hasCredentials: false },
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

  it('forgets what was read through the active connection when it may reach another account', async () => {
    setActiveConnectionId('conn-1')
    await saveAfter(() => fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'other-account' } }))
    await waitFor(() => expect(session.forgetConnectionData).toHaveBeenCalledTimes(1))
  })

  it.each([
    ['only its name changed', 'conn-1', 'Name'],
    ['another connection is active', 'conn-2', 'Username'],
  ])('keeps it when %s', async (_why, active, field) => {
    setActiveConnectionId(active)
    await saveAfter(() => fireEvent.change(screen.getByLabelText(field), { target: { value: 'x' } }))
    await screen.findByText('saved')
    expect(session.forgetConnectionData).not.toHaveBeenCalled()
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
