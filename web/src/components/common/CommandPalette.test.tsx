import { beforeEach, describe, it, expect, vi } from 'vitest'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { act, fireEvent, render, screen } from '@/test/utils'
import { usePreferencesStore } from '@/stores/preferencesStore'
import { getStreamNames } from '@/api/streams'
import CommandPalette from './CommandPalette'

vi.mock('@/api/streams', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/streams')>()),
  getStreamNames: vi.fn(),
}))
vi.mock('@/api/management', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/management')>()),
  listObjectBuckets: vi.fn(async () => []),
}))
vi.mock('@/contexts/settings', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/contexts/settings')>()),
  useDisplayPreferences: () => ({ density: 'comfortable' }),
}))

Element.prototype.scrollIntoView = () => undefined
vi.stubGlobal('ResizeObserver', class {
  observe() {}
  unobserve() {}
  disconnect() {}
})

const Location = () => {
  const { pathname, state } = useLocation()
  return <p data-testid="location">{pathname + JSON.stringify(state ?? '')}</p>
}

function renderPalette(path = '/c/c1/streams') {
  render(
    <MemoryRouter initialEntries={[path]}>
      <CommandPalette />
      <Location />
    </MemoryRouter>,
  )
  fireEvent.keyDown(document, { key: 'k', code: 'KeyK', metaKey: true, ctrlKey: true })
}

const option = (name: string) => screen.findByRole('option', { name })
const recent = () => screen.getByText('Recent').closest('[cmdk-group]')?.querySelectorAll('[cmdk-item]')

describe('CommandPalette', () => {
  beforeEach(() => {
    usePreferencesStore.setState({ recentCommands: [] })
    vi.mocked(getStreamNames).mockReset().mockResolvedValue(['ORDERS', 'KV_config', 'OBJ_files'])
  })

  it('says why the streams are not listed and tries again', async () => {
    vi.mocked(getStreamNames).mockRejectedValue(new Error('no permission'))
    renderPalette()
    expect(await screen.findByRole('alert')).toHaveTextContent('Streams and buckets are not listed: no permission')

    vi.mocked(getStreamNames).mockResolvedValue(['ORDERS'])
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await option('Stream: ORDERS')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('reads the streams and buckets itself and opens them on the connection of the tab', async () => {
    let answer: (names: string[]) => void = () => {}
    vi.mocked(getStreamNames).mockReturnValue(new Promise((resolve) => (answer = resolve)))
    renderPalette()
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'ORDERS' } })
    expect(screen.getByText('Loading streams and buckets…')).toBeInTheDocument()

    await act(async () => answer(['ORDERS', 'KV_config']))
    fireEvent.click(await option('Stream: ORDERS'))

    expect(screen.getByTestId('location')).toHaveTextContent('/c/c1/streams/ORDERS/messages')
  })

  it('lists the streams and buckets opened before among the recent commands', async () => {
    const other = Array.from({ length: 6 }, (_, i) => `stream-ELSEWHERE_${i}`)
    usePreferencesStore.setState({ recentCommands: ['kv-config', 'stream-ORDERS', ...other, 'go-services'] })
    renderPalette()
    await option('KV bucket: config')

    expect([...(recent() ?? [])].map((item) => item.textContent?.replace('↻', ''))).toEqual(['KV bucket: config', 'Stream: ORDERS', 'Go to Services'])
  })

  it('goes to the list of connections on Disconnect', async () => {
    renderPalette()
    fireEvent.click(await option('Disconnect'))
    expect(screen.getByTestId('location')).toHaveTextContent('/{"choosing":true}')
  })

  it('offers only the settings without a connection', async () => {
    renderPalette('/')
    expect(await option('Settings: Mappings')).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: 'Go to Streams' })).not.toBeInTheDocument()
    expect(getStreamNames).not.toHaveBeenCalled()
  })
})
