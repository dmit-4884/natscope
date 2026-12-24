import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryRouter, matchRoutes, RouterProvider } from 'react-router-dom'
import { act, fireEvent, render, screen, waitFor, within } from '@/test/utils'
import type { SavedConnection } from '@/api/connections'
import * as connectionsApi from '@/api/connections'
import { getHealth } from '@/api/stats'
import { leaveConnection } from '@/contexts/connection'
import { loadPublishDraft, unsentMessages } from '@/stores/drafts/publishDraft'
import { connectionPaths } from '@/utils/paths'
import { router } from './router'

vi.mock('@/api/connections', async (importOriginal) => ({
  ...(await importOriginal<typeof connectionsApi>()),
  getConnections: vi.fn(),
  testConnection: vi.fn(async () => ({ success: true })),
  getSidebarLayout: vi.fn(() => new Promise(() => {})),
}))
vi.mock('@/api/stats', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/stats')>()),
  getHealth: vi.fn(),
}))
vi.mock('@/api/streams', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/streams')>()),
  getStreamNames: vi.fn(async () => []),
}))

const routeOf = (path: string) => {
  const matches = matchRoutes(router.routes, path) ?? []
  return { path: matches.map((m) => m.route.path).filter(Boolean).slice(2).join('/'), bucket: matches[matches.length - 1]?.params.bucketName }
}

describe('bucket routes', () => {
  const paths = connectionPaths('c1')

  it('opens an existing bucket named "new" and keeps the create page', () => {
    expect(routeOf(paths.newKVBucket)).toEqual({ path: 'kv/new', bucket: undefined })
    expect(routeOf(paths.kvBucket('new'))).toEqual({ path: 'kv/:bucketName/view', bucket: 'new' })
    expect(routeOf(paths.newObjectBucket)).toEqual({ path: 'objects/new', bucket: undefined })
    expect(routeOf(paths.objectBucket('new'))).toEqual({ path: 'objects/:bucketName/view', bucket: 'new' })
  })

  it.each(['CONFIG', 'New', 'NEW'])('opens a bucket or a stream named "%s"', (name) => {
    expect(routeOf(paths.kvBucket(name))).toEqual({ path: 'kv/:bucketName', bucket: name })
    expect(routeOf(paths.objectBucket(name))).toEqual({ path: 'objects/:bucketName', bucket: name })
    expect(matchRoutes(router.routes, paths.stream(name))?.some((m) => m.params.streamName === name)).toBe(true)
  })
})

// The Request of Node takes no AbortSignal of jsdom, and the router passes one with every navigation.
Element.prototype.scrollIntoView = () => undefined

const NodeRequest = Request
class RequestWithoutSignal extends NodeRequest {
  constructor(input: RequestInfo | URL, init?: RequestInit) {
    super(input, { ...init, signal: undefined })
  }
}
vi.stubGlobal('Request', RequestWithoutSignal)

const saved = (id: string, over: Partial<SavedConnection> = {}): SavedConnection => ({
  id, name: id, urls: [`nats://${id}:4222`], readOnly: false, createdAt: 0, updatedAt: 0, ...over,
})

/** Another tab moved on to this connection. */
function lastUsed(id: string) {
  const items = new Map([['natscope:last-connection', id]])
  vi.stubGlobal('localStorage', { getItem: (key: string) => items.get(key) ?? null, setItem: vi.fn(), removeItem: vi.fn(), length: 0 })
}

async function open(path: string) {
  const memory = createMemoryRouter(router.routes, { initialEntries: [path] })
  render(<RouterProvider router={memory} />)
  // The connections answer.
  await waitFor(() => expect(connectionsApi.getConnections).toHaveBeenCalled())
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)))
  return () => memory.state.location.pathname + memory.state.location.search
}

describe('the frame of the pages', () => {
  beforeEach(() => {
    vi.mocked(connectionsApi.getConnections).mockResolvedValue([saved('dev'), saved('eu', { label: { text: 'PROD', color: 'red' } })])
    vi.mocked(getHealth).mockResolvedValue({ url: 'nats://dev:4222', status: 'connected' })
  })
  afterEach(() => {
    vi.clearAllMocks()
    leaveConnection('dev')
    vi.unstubAllGlobals()
    vi.stubGlobal('Request', RequestWithoutSignal)
  })

  it('keeps the connection of the address in the settings, whichever was used last', async () => {
    lastUsed('eu')
    const location = await open('/c/dev/settings/preferences')
    expect(await screen.findByRole('button', { name: /dev/ })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Close settings' }))
    expect(location()).toBe('/c/dev/streams')
  })

  it('goes from the settings without a connection back to the list', async () => {
    lastUsed('eu')
    const location = await open('/settings/preferences')
    fireEvent.click(await screen.findByRole('button', { name: 'Close settings' }))
    expect(location()).toBe('/')
    expect(await screen.findByRole('heading', { name: 'Saved Connections' })).toBeInTheDocument()
  })

  it('names the page and the connection in the title of the browser tab', async () => {
    await open('/c/eu/streams')
    await waitFor(() => expect(document.title).toBe('Streams · eu [PROD] · Natscope'))
  })

  it.each([
    ['/nope', 'Page not found · Natscope', '/'],
    ['/settings/zzz', 'Page not found · Natscope', '/'],
    ['/c/dev/settings/zzz', 'Page not found · Natscope', '/c/dev/streams'],
    ['/c/dev/streams/ORDERS/zzz', 'Page not found · dev · Natscope', '/c/dev/streams'],
    ['/streams/ORDERS/messages', 'Page not found · Natscope', '/'],
  ])('says that %s is no page, with a way on', async (path, title, home) => {
    await open(path)
    expect(screen.getByRole('heading', { name: 'Page Not Found' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Go Back' })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Go Home' })).toHaveAttribute('href', home)
    expect(document.title).toBe(title)
    expect(screen.getAllByRole('main')).toHaveLength(1)
  })

  it('opens the page of a link that names an unknown connection on the one the user picks', async () => {
    const location = await open('/c/gone/subscribe?x=1')
    expect(document.title).toBe('Subscribe · Connection not found · Natscope')

    fireEvent.click(screen.getByRole('button', { name: /dev/ }))

    await waitFor(() => expect(location()).toBe('/c/dev/subscribe?x=1'))
  })

  it('opens the pages all the same when the list of connections does not load', async () => {
    // A page of the test before may have asked after its mocks were cleared.
    vi.mocked(connectionsApi.getConnections).mockClear().mockRejectedValue(new Error('backend is down'))
    await open('/c/dev/streams')
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)))

    expect(screen.getByRole('heading', { name: 'Streams', level: 1 })).toBeInTheDocument()
    expect(connectionsApi.getConnections).toHaveBeenCalledTimes(1)

    vi.mocked(connectionsApi.getConnections).mockResolvedValue([saved('dev')])
    fireEvent.click(screen.getByRole('button', { name: /Unknown connection/ }))
    expect(await screen.findByRole('link', { name: /^Active connection dev/ })).toBeInTheDocument()
  })

  it('hands out the messages typed for a connection that was deleted', async () => {
    loadPublishDraft({ connectionId: 'gone', streamName: 'ORDERS' }, 'orders.new', { messageJson: '{"typed":1}' })
    await open('/c/gone/streams/ORDERS/publish')
    const unsent = within(screen.getByRole('region', { name: 'Unsent messages' }))
    expect(unsent.getByText('ORDERS · orders.new')).toBeInTheDocument()
    expect(unsent.getByText('{"typed":1}')).toBeInTheDocument()

    fireEvent.click(unsent.getByRole('button', { name: 'Discard' }))
    expect(screen.queryByRole('region', { name: 'Unsent messages' })).not.toBeInTheDocument()
    expect(unsentMessages('gone')).toEqual([])
  })

  it('keeps the page of a connection deleted in the meantime and says so', async () => {
    const location = await open('/c/eu/streams')
    await waitFor(() => expect(screen.getByTestId('connected-url')).toBeInTheDocument())

    vi.mocked(connectionsApi.getConnections).mockResolvedValue([saved('dev')])
    fireEvent.click(screen.getByRole('button', { name: /nats:/ }))

    expect(await screen.findByRole('heading', { name: 'Connection "eu" was deleted' })).toBeInTheDocument()
    expect(location()).toBe('/c/eu/streams')
  })
})
