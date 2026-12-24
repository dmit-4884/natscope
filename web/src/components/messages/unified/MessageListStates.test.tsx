import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { LiveFeed, type FeedLink } from '@/contexts/live'
import { LiveLinkNotice } from './LiveLinkNotice'
import { EmptyFeedState, MessagesLoading } from './MessageListStates'

describe('MessagesLoading', () => {
  it('stays out of sight for a quick answer', () => {
    const { container } = render(<MessagesLoading />)
    expect(container.firstElementChild).toHaveClass('reveal-after-delay')
  })
})

describe('LiveLinkNotice', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  const notice = (link: FeedLink) => {
    const onConnect = vi.fn()
    render(<LiveLinkNotice link={link} onConnect={onConnect} />)
    return onConnect
  }

  it('takes no room for a connection that opens within a moment', () => {
    vi.useFakeTimers()
    notice({ status: 'connecting' })
    expect(screen.queryByRole('status')).not.toBeInTheDocument()

    act(() => vi.advanceTimersByTime(250))
    expect(screen.getByRole('status')).toHaveTextContent('Connecting…')
  })

  it('offers a way back from everything that is not live', () => {
    const onConnect = notice({ status: 'reconnecting', error: 'Natscope does not answer' })
    expect(screen.getByRole('status')).toHaveTextContent('Not live: Natscope does not answer. Trying again…')
    fireEvent.click(screen.getByRole('button', { name: 'Reconnect now' }))
    expect(onConnect).toHaveBeenCalled()
  })

  it('says why a tab too many is not live', () => {
    const onConnect = notice({ status: 'stopped', cause: 'too_many', error: 'x' })
    expect(screen.getByRole('status')).toHaveTextContent('This tab is not live: other tabs of this browser are.')
    fireEvent.click(screen.getByRole('button', { name: 'Make it live here' }))
    expect(onConnect).toHaveBeenCalled()
  })

  it('stays away while the view is live', () => {
    notice({ status: 'live', natsDown: false })
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })
})

describe('EmptyFeedState', () => {
  const state = new LiveFeed(50).getState()
  const empty = (change: Partial<typeof state>, filtered = false) => render(<EmptyFeedState feed={{ ...state, ...change }} filtered={filtered} onConnect={() => {}} />)

  it('promises new messages only while the view is live', () => {
    empty({ link: { status: 'live', natsDown: false } })
    expect(screen.getByText('Waiting for messages…')).toBeInTheDocument()
  })

  it('names the missing right in place of the messages', () => {
    const access = { status: 'denied' as const, operation: 'publish' as const, subject: '$JS.API.CONSUMER.CREATE.FEED.>' }
    empty({ link: { status: 'stopped', cause: 'failed', error: 'x', access } })
    expect(screen.getByText('publish to $JS.API.CONSUMER.CREATE.FEED.>')).toBeInTheDocument()
    expect(screen.getByText(/set the fetch method to Direct/)).toBeInTheDocument()
    expect(screen.queryByText(/Waiting/)).not.toBeInTheDocument()
  })

  it('counts what waits behind a pause and what the filter hides', () => {
    const { unmount } = empty({ paused: true, waiting: 20_000 })
    expect(screen.getByText('20,000 messages came meanwhile. Press Resume to see them.')).toBeInTheDocument()
    unmount()
    empty({ link: { status: 'live', natsDown: false }, counts: { received: 508, filtered: 508, skipped: 0 } }, true)
    expect(screen.getByText(/The filter has hidden 508 messages so far/)).toBeInTheDocument()
  })
})
