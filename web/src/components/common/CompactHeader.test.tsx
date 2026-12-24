import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { act, fireEvent, render, screen } from '@/test/utils'
import type { SavedConnection } from '@/api/connections'
import { getServerInfo } from '@/api/stats'
import { rememberTabPage } from '@/contexts/connection'
import CompactHeader from './CompactHeader'

vi.mock('@/api/stats', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/stats')>()),
  getServerInfo: vi.fn(() => new Promise(() => {})),
}))

const saved = (id: string, name: string): SavedConnection => ({
  id, name, urls: [`nats://${name}-1:4222`, `nats://${name}-2:4222`], readOnly: false, createdAt: 0, updatedAt: 0,
})

const state = vi.hoisted(() => ({
  health: { status: 'connected', url: undefined as string | undefined },
  list: undefined as SavedConnection[] | undefined,
  refetch: vi.fn(),
}))

vi.mock('@/api/connections', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/connections')>()),
  getConnections: state.refetch,
}))
vi.mock('@/contexts/connection', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/contexts/connection')>()),
  useConnectionHealth: () => ({ ...state.health, serverVersion: undefined, refetch: vi.fn() }),
}))

const Location = () => <p data-testid="location">{useLocation().pathname}</p>

async function renderHeader(path = '/c/conn-1/kv/config') {
  render(
    <MemoryRouter initialEntries={[path]}>
      <CompactHeader />
      <Location />
    </MemoryRouter>,
  )
  await act(async () => {
    if (vi.isFakeTimers()) await vi.advanceTimersByTimeAsync(20)
    else await new Promise((resolve) => setTimeout(resolve, 20))
  })
}

const openMenu = () => fireEvent.click(screen.getByRole('button', { expanded: false }))
const location = () => screen.getByTestId('location').textContent

describe('CompactHeader', () => {
  beforeEach(() => {
    state.health = { status: 'connected', url: undefined }
    state.refetch.mockReset().mockResolvedValue([saved('conn-1', 'local'), saved('conn-2', 'prod')])
  })
  afterEach(() => void vi.useRealTimers())

  it('says Connecting only when connecting takes a while', async () => {
    vi.useFakeTimers()
    state.health.status = 'connecting'
    await renderHeader()
    expect(screen.queryByText('Connecting')).not.toBeInTheDocument()

    act(() => vi.advanceTimersByTime(350))
    expect(screen.getByText('Connecting')).toBeInTheDocument()
  })

  it('announces its connection menu and closes it on Escape', async () => {
    await renderHeader()
    const trigger = screen.getByRole('button', { name: /local/ })
    expect(trigger).toHaveAttribute('aria-haspopup', 'true')

    fireEvent.click(trigger)
    expect(trigger).toHaveAttribute('aria-expanded', 'true')
    fireEvent.keyDown(document, { key: 'Escape' })

    expect(trigger).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText('Manage Connections')).not.toBeInTheDocument()
  })

  it('stays open when the focus goes to nothing, as in Safari under a pressed link, and closes when it moves on', async () => {
    await renderHeader()
    const trigger = screen.getByRole('button', { name: /nats:\/\// })
    fireEvent.click(trigger)
    fireEvent.blur(trigger, { relatedTarget: null })
    expect(trigger).toHaveAttribute('aria-expanded', 'true')

    fireEvent.blur(trigger, { relatedTarget: screen.getByRole('link', { name: 'Settings' }) })
    expect(trigger).toHaveAttribute('aria-expanded', 'false')
  })

  it('starts loading the server information as the pointer reaches its button', async () => {
    await renderHeader()

    fireEvent.mouseEnter(screen.getByRole('button', { name: 'Server information' }))

    expect(vi.mocked(getServerInfo)).toHaveBeenCalledWith('conn-1', expect.any(AbortSignal))
  })

  it('names the server the connection is on, and all of them while it is on none', async () => {
    state.health = { status: 'connected', url: 'nats://local-2:4222' }
    await renderHeader()
    expect(screen.getByTestId('connected-url')).toHaveTextContent(/^nats:\/\/local-2:4222$/)
  })

  it('names all servers while it is on none', async () => {
    state.health = { status: 'reconnecting', url: undefined }
    await renderHeader()
    expect(screen.getByTestId('connected-url')).toHaveTextContent('nats://local-1:4222, nats://local-2:4222')
  })

  it('stays on the page when the current connection is chosen, and links the others', async () => {
    await renderHeader()
    openMenu()
    fireEvent.click(screen.getByRole('link', { name: /^Active connection local/ }))
    expect(location()).toBe('/c/conn-1/kv/config')

    openMenu()
    fireEvent.click(screen.getByRole('link', { name: /prod/ }))
    expect(location()).toBe('/c/conn-2/streams')
  })

  it('goes back from the settings to the page they were opened from', async () => {
    rememberTabPage('/c/conn-1/kv/config')
    await renderHeader('/c/conn-1/settings/mappings')
    openMenu()
    fireEvent.click(screen.getByRole('link', { name: /^Active connection local/ }))
    expect(location()).toBe('/c/conn-1/kv/config')
  })

  it('opens the connections whichever settings tab was open last', async () => {
    await renderHeader()
    openMenu()
    expect(screen.getByRole('link', { name: 'Manage Connections' })).toHaveAttribute('href', '/c/conn-1/settings/connections')
  })

  it('says why the connections did not load and tries again', async () => {
    state.refetch.mockRejectedValue(new Error('backend is down'))
    await renderHeader()
    openMenu()
    expect(await screen.findByRole('alert')).toHaveTextContent('backend is down')
    expect(screen.queryByText('No saved connections')).not.toBeInTheDocument()

    state.refetch.mockResolvedValue([saved('conn-1', 'local')])
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByRole('link', { name: /^Active connection local/ })).toBeInTheDocument()
  })
})
