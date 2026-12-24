import { useLayoutEffect, useState } from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, within } from '@/test/utils'
import { dropConnectionDrafts } from '@/stores/drafts/draftStore'
import { LiveFeed, useLiveFeed, type FeedState, type LiveMessage } from '@/contexts/live'
import type { StreamInfo } from '@/types/nats'
import { SubscribeSessionProvider } from './SubscribeSessionProvider'
import SubscribePage from './SubscribePage'

vi.mock('react-router-dom', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-router-dom')>()),
  useOutletContext: () => ({ connectionId: 'conn-1', handleOpenMappings: vi.fn() }),
}))

const mappingItems = vi.hoisted(() => ({ data: [] as { pattern: string }[] }))

vi.mock('@/contexts/mappings', () => ({
  useMappingItems: () => mappingItems,
}))

const updateSettings = vi.hoisted(() => vi.fn())
const livePolicy = vi.hoisted(() => ({ maxDisplayRate: 0 }))

vi.mock('@/contexts/settings', () => ({
  useLivePolicy: () => livePolicy,
  useSettings: () => ({ data: {} }),
  useUpdateSettings: () => ({ mutate: updateSettings }),
  useDisplayPreferences: () => ({ density: 'comfortable', timestampFormat: 'relative' }),
}))

const streamSubjects = vi.hoisted(() => ({ list: [] as string[], streamOf: (_: string): Partial<StreamInfo> | null => null }))

vi.mock('@/contexts/streams', () => ({
  useAllStreamSubjects: () => streamSubjects.list,
  useSubjectStream: () => streamSubjects.streamOf,
}))

vi.mock('@/contexts/live', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/contexts/live')>()),
  useLiveFeed: vi.fn(),
}))

vi.mock('../messages/UnifiedMessageViewer', () => ({
  default: () => <div data-testid="viewer" />,
}))

vi.mock('../messages/unified/MessageVirtualTable', () => ({
  MessageVirtualTable: ({ messages, isRequest }: { messages: LiveMessage[]; isRequest: (m: LiveMessage) => boolean }) => (
    <ul data-testid="feed">
      {messages.map((m) => (
        <li key={m.id}>
          {m.subject}
          {isRequest(m) && ' request'}
        </li>
      ))}
    </ul>
  ),
}))

const mockedLive = vi.mocked(useLiveFeed)

const connect = vi.fn()

function liveState(over: Partial<FeedState> = {}): ReturnType<typeof useLiveFeed> {
  const counts = { received: over.rows?.length ?? 0, filtered: 0, skipped: 0 }
  return { ...new LiveFeed(100).getState(), link: { status: 'live', natsDown: false }, counts, connect, ...over }
}

/** What the page listens to now. */
const listening = () => {
  const { source, enabled } = mockedLive.mock.lastCall![0]
  return enabled && source && 'subjects' in source ? source.subjects : null
}

function message(id: string, subject: string): LiveMessage {
  return { id, subject, timestamp: Date.now(), data_base64: '', data_size: 0, content_type: 'text', headers: {} }
}

function renderPage() {
  return render(
    <SubscribeSessionProvider connectionId="conn-1">
      <SubscribePage />
    </SubscribeSessionProvider>,
  )
}

function AwayAndBack() {
  const [here, setHere] = useState(true)
  return (
    <>
      <button type="button" onClick={() => setHere((v) => !v)}>
        Toggle page
      </button>
      {here ? <SubscribePage /> : <p>Another page</p>}
    </>
  )
}

const input = () => screen.getByLabelText('Subjects')
const chips = () => screen.queryAllByTestId('subject-chip')

function addSubject(subject: string) {
  fireEvent.change(input(), { target: { value: subject } })
  fireEvent.keyDown(input(), { key: 'Enter' })
}

describe('SubscribePage', () => {
  beforeEach(() => {
    dropConnectionDrafts('conn-1')
    mappingItems.data = []
    streamSubjects.list = []
    streamSubjects.streamOf = () => null
    mockedLive.mockReset()
    mockedLive.mockReturnValue(liveState())
  })

  it('starts on Cmd/Ctrl+Enter while suggestions are open', () => {
    mappingItems.data = [{ pattern: 'audit.>' }]
    renderPage()
    addSubject('orders.>')
    fireEvent.focus(input())
    fireEvent.keyDown(input(), { key: 'Enter', metaKey: true })

    expect(listening()).toEqual(['orders.>'])
    expect(input()).toHaveValue('')
  })

  it('does not pick a suggestion on Enter in the empty field', () => {
    mappingItems.data = [{ pattern: 'audit.>' }]
    renderPage()
    fireEvent.focus(input())
    fireEvent.keyDown(input(), { key: 'Enter' })

    expect(input()).toHaveValue('')
    fireEvent.keyDown(input(), { key: 'ArrowDown' })
    fireEvent.keyDown(input(), { key: 'Enter' })
    expect(input()).toHaveValue('audit.>')
  })

  it('says what to do before the first subscription', () => {
    renderPage()
    expect(screen.getByText(/Press Enter to start listening/)).toBeInTheDocument()
    expect(screen.getByTestId('subscribe-status')).toHaveTextContent('Not subscribed')
  })

  it('asks for a subject instead of starting with none', () => {
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: 'Subscribe' }))
    expect(screen.getByTestId('subject-error')).toHaveTextContent('Add a subject to subscribe to')
    expect(mockedLive).not.toHaveBeenCalledWith(expect.objectContaining({ enabled: true }))
  })

  it('adds subjects as chips on Enter and removes them with Backspace', () => {
    renderPage()
    addSubject('orders.>')
    addSubject('payments.*')
    expect(chips().map((c) => c.textContent)).toEqual(['orders.>', 'payments.*'])

    fireEvent.keyDown(input(), { key: 'Backspace' })
    expect(chips().map((c) => c.textContent)).toEqual(['orders.>'])
  })

  it('rejects an invalid subject inline', () => {
    renderPage()
    addSubject('orders..x')
    expect(screen.getByTestId('subject-error')).toBeInTheDocument()
    expect(input()).toHaveAttribute('aria-invalid', 'true')
    expect(chips()).toHaveLength(0)
  })

  it('starts the subscription with the typed subject and waits for messages', () => {
    renderPage()
    fireEvent.change(input(), { target: { value: 'orders.>' } })
    fireEvent.click(screen.getByRole('button', { name: 'Subscribe' }))

    expect(listening()).toEqual(['orders.>'])
    expect(screen.getByTestId('subscribe-status')).toHaveTextContent('Live')
    expect(screen.getByText('Waiting for messages…')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Stop' })).toBeInTheDocument()
  })

  it('keeps its header the same when the feed starts, so Stop lands where Subscribe was', () => {
    renderPage()
    const header = () => screen.getByRole('heading', { name: 'Subscribe' }).closest('.border-b')
    const before = header()?.className
    fireEvent.change(input(), { target: { value: 'orders.>' } })
    fireEvent.click(screen.getByRole('button', { name: 'Subscribe' }))

    expect(header()?.className).toBe(before)
    expect(screen.getByText(/Watch messages live as they are published/)).toBeInTheDocument()
  })

  it('marks a refused subject while the others keep receiving', () => {
    mockedLive.mockReturnValue(liveState({ deniedSubjects: ['secret.>'], rows: [message('1', 'orders.new')] }))
    renderPage()
    addSubject('orders.>')
    addSubject('secret.>')

    const denied = chips().find((c) => c.dataset.denied)
    expect(denied).toHaveTextContent('secret.>')
    expect(denied).toHaveTextContent('no permission')
    expect(chips().filter((c) => c.dataset.denied)).toHaveLength(1)
    expect(within(screen.getByTestId('feed')).getByText('orders.new')).toBeInTheDocument()
  })

  it('says why the subscription is down and offers to connect again', () => {
    mockedLive.mockReturnValue(liveState({ link: { status: 'stopped', cause: 'failed', error: 'Connection not found' } }))
    renderPage()
    addSubject('orders.>')

    expect(screen.getByTestId('subscribe-status')).toHaveTextContent('Not live')
    expect(screen.getByTestId('live-notice')).toHaveTextContent('Not live: Connection not found')
    fireEvent.click(screen.getByRole('button', { name: 'Reconnect' }))
    expect(connect).toHaveBeenCalled()
  })

  it('says the subscription is reconnecting while NATS is down', () => {
    mockedLive.mockReturnValue(liveState({ link: { status: 'live', natsDown: true } }))
    renderPage()
    addSubject('orders.>')

    expect(screen.getByTestId('subscribe-status')).toHaveTextContent('Reconnecting…')
  })

  it('shows the missing permission when every subject is refused', () => {
    mockedLive.mockReturnValue(liveState({ deniedSubjects: ['secret.>'] }))
    renderPage()
    addSubject('secret.>')

    expect(screen.getByText('No permission to subscribe')).toBeInTheDocument()
    expect(screen.getByText(/subscribe to secret\.>/)).toBeInTheDocument()
    expect(screen.getByTestId('subscribe-status')).toHaveTextContent('No permission')
    expect(screen.queryByRole('button', { name: 'Pause' })).not.toBeInTheDocument()
  })

  it('keeps received messages after Stop and says how to resume', () => {
    mockedLive.mockReturnValue(liveState({ rows: [message('1', 'orders.new')] }))
    renderPage()
    addSubject('orders.>')
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }))

    expect(screen.getByTestId('subscribe-stopped')).toBeInTheDocument()
    expect(within(screen.getByTestId('feed')).getByText('orders.new')).toBeInTheDocument()
    expect(listening()).toBeNull()
  })

  it('stops the subscription when another page opens and keeps its messages', () => {
    mockedLive.mockReturnValue(liveState({ rows: [message('1', 'orders.new')] }))
    render(
      <SubscribeSessionProvider connectionId="conn-1">
        <AwayAndBack />
      </SubscribeSessionProvider>,
    )
    addSubject('orders.>')

    fireEvent.click(screen.getByRole('button', { name: 'Toggle page' }))
    expect(screen.getByText('Another page')).toBeInTheDocument()
    expect(listening()).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Toggle page' }))
    expect(screen.getByTestId('subscribe-stopped')).toBeInTheDocument()
    expect(chips().map((c) => c.textContent)).toEqual(['orders.>'])
    expect(within(screen.getByTestId('feed')).getByText('orders.new')).toBeInTheDocument()
  })

  it('drops the session in the first frame on another connection', () => {
    const frames: string[] = []
    function Frame() {
      useLayoutEffect(() => {
        frames.push(screen.queryByTestId('subscribe-status')?.textContent ?? '')
      })
      return null
    }
    const page = (connectionId: string) => (
      <SubscribeSessionProvider key={connectionId} connectionId={connectionId}>
        <SubscribePage />
        <Frame />
      </SubscribeSessionProvider>
    )
    const view = render(page('conn-1'))
    addSubject('orders.>')
    frames.length = 0

    view.rerender(page('conn-2'))

    expect(frames[0]).not.toContain('Live')
  })

  it('keeps a stopped feed while another page is open', () => {
    mockedLive.mockReturnValue(liveState({ rows: [message('1', 'orders.new')] }))
    render(
      <SubscribeSessionProvider connectionId="conn-1">
        <AwayAndBack />
      </SubscribeSessionProvider>,
    )
    addSubject('orders.>')
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }))

    fireEvent.click(screen.getByRole('button', { name: 'Toggle page' }))
    fireEvent.click(screen.getByRole('button', { name: 'Toggle page' }))

    expect(screen.getByTestId('subscribe-stopped')).toBeInTheDocument()
    expect(within(screen.getByTestId('feed')).getByText('orders.new')).toBeInTheDocument()
  })

  it('mutes a noisy subject and lets it back in', () => {
    mockedLive.mockReturnValue(
      liveState({
        rows: [message('1', 'metrics.cpu'), message('2', 'orders.new')],
        subjectCounts: { 'metrics.cpu': 1, 'orders.new': 1 },
      }),
    )
    renderPage()
    addSubject('>')

    fireEvent.click(screen.getByRole('button', { name: 'Mute metrics.cpu' }))
    expect(within(screen.getByTestId('feed')).queryByText('metrics.cpu')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Mute metrics.cpu' })).not.toBeInTheDocument()
    expect(mockedLive).toHaveBeenLastCalledWith(expect.objectContaining({ source: { subjects: ['>'], exclude: ['metrics.cpu'] } }))

    fireEvent.click(screen.getByRole('button', { name: 'Unmute metrics.cpu' }))
    expect(within(screen.getByTestId('feed')).getByText('metrics.cpu')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Mute metrics.cpu' })).toBeInTheDocument()
  })

  it('opens the details only for a selected message', () => {
    mockedLive.mockReturnValue(liveState({ rows: [message('1', 'orders.new')] }))
    renderPage()
    addSubject('orders.>')

    expect(screen.queryByTestId('viewer')).not.toBeInTheDocument()
  })

  it('keeps the display rate to this subscription', () => {
    Element.prototype.scrollIntoView = vi.fn()
    renderPage()
    addSubject('orders.>')
    fireEvent.click(screen.getByRole('button', { name: 'Options' }))
    fireEvent.click(screen.getByRole('combobox', { name: 'Display rate' }))
    fireEvent.click(screen.getByRole('option', { name: '5 msg/s' }))

    expect(mockedLive).toHaveBeenLastCalledWith(expect.objectContaining({ maxDisplayRate: 5 }))
    expect(updateSettings).not.toHaveBeenCalled()
  })

  it('names a display rate from the settings that the list does not offer', () => {
    livePolicy.maxDisplayRate = 100
    try {
      Element.prototype.scrollIntoView = vi.fn()
      renderPage()
      addSubject('orders.>')

      fireEvent.click(screen.getByRole('button', { name: 'Options · up to 100 msg/s' }))
      expect(screen.getByRole('combobox', { name: 'Display rate' })).toHaveTextContent('100 msg/s')
    } finally {
      livePolicy.maxDisplayRate = 0
    }
  })

  it('shows how many messages wait while paused', () => {
    mockedLive.mockReturnValue(liveState({ paused: true, waiting: 1234, rows: [message('1', 'orders.new')] }))
    renderPage()
    addSubject('orders.>')

    expect(screen.getByRole('button', { name: 'Resume (+1,234)' })).toBeInTheDocument()
  })

  it('accounts for every message', () => {
    mockedLive.mockReturnValue(
      liveState({ rows: [message('1', 'orders.new')], counts: { received: 250, filtered: 0, skipped: 12 } }),
    )
    renderPage()
    addSubject('orders.>')

    expect(screen.getByTestId('feed-counts')).toHaveTextContent('250 messages received · 12 skipped · 238 shown · the list keeps the last 100')
  })

  it('marks only the messages whose sender waits for a reply', () => {
    streamSubjects.streamOf = (subject) =>
      subject.startsWith('feed.') ? { name: 'FEED', config: { name: 'FEED', retention: 'limits' } } : null
    const withReply = (id: string, subject: string, reply = '_INBOX.1'): LiveMessage => ({ ...message(id, subject), reply })
    mockedLive.mockReturnValue(
      liveState({
        rows: [withReply('1', 'feed.1'), withReply('2', 'ask.echo'), message('3', 'plain'), withReply('4', 'taken', '$JS.ACK.S.c.1.1.1.1.0')],
      }),
    )
    renderPage()
    addSubject('>')

    expect(screen.getAllByText(/ request$/).map((row) => row.textContent)).toEqual(['ask.echo request'])
  })

  it('remembers a subject added to the running subscription', () => {
    renderPage()
    addSubject('orders.>')
    addSubject('only.running')
    fireEvent.click(screen.getByRole('button', { name: 'Remove only.running' }))
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }))

    expect(within(screen.getByRole('group', { name: 'Recent' })).getByRole('button', { name: 'only.running' })).toBeInTheDocument()
  })

  it('starts listening on Enter and adds more subjects to the running subscription', () => {
    renderPage()
    addSubject('orders.>')
    expect(listening()).toEqual(['orders.>'])

    addSubject('payments.*')
    expect(listening()).toEqual(['orders.>', 'payments.*'])
  })

  it('closes the suggestions once the subject is added', () => {
    mappingItems.data = [{ pattern: 'audit.>' }]
    renderPage()
    fireEvent.focus(input())
    expect(screen.getByRole('listbox')).toBeInTheDocument()
    addSubject('orders.>')

    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
  })

  it('does not stop or restart a running subscription on Enter in the empty field', () => {
    renderPage()
    addSubject('orders.>')
    fireEvent.keyDown(input(), { key: 'Enter' })

    expect(screen.queryByTestId('subject-error')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Stop' })).toBeInTheDocument()
  })

  it('subscribes at once to a picked preset, stream subject or recent subject', () => {
    streamSubjects.list = ['$KV.settings.>', 'shop.orders.*']
    renderPage()
    expect(screen.queryByRole('button', { name: '$KV.settings.>' })).not.toBeInTheDocument()
    fireEvent.click(within(screen.getByRole('group', { name: 'From your streams' })).getByRole('button', { name: 'shop.orders.*' }))
    expect(listening()).toEqual(['shop.orders.*'])

    fireEvent.click(screen.getByRole('button', { name: 'Stop' }))
    fireEvent.click(screen.getByRole('button', { name: 'Remove shop.orders.*' }))
    expect(screen.getByRole('button', { name: /all JetStream events/i })).toBeInTheDocument()

    fireEvent.click(within(screen.getByRole('group', { name: 'Recent' })).getByRole('button', { name: 'shop.orders.*' }))
    expect(chips().map((c) => c.textContent)).toEqual(['shop.orders.*'])
    expect(screen.getByRole('button', { name: 'Stop' })).toBeInTheDocument()
  })
})
