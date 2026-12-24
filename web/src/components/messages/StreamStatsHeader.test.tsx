import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { Code, ConnectError } from '@connectrpc/connect'
import StreamStatsHeader from './StreamStatsHeader'

const { detail } = vi.hoisted(() => ({
  detail: { data: { state: { messages: 1234, bytes: 2048, consumer_count: 2 }, cluster: { name: 'C1' } } },
}))

vi.mock('@/contexts/streams', () => ({ useStreamDetail: () => detail }))

const SPEED = { messages: 12, bytes: 4096 }

const LEVEL_WIDTHS = [600, 420, 300]
let containerWidth = 0

function labels() {
  const row = screen.getByTestId('stream-stats')
  return Array.from(row.children)
    .filter((el) => !el.hasAttribute('aria-hidden'))
    .map((el) => el.firstElementChild)
}

describe('StreamStatsHeader', () => {
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.dataset.testid === 'stream-stats' ? containerWidth : 0
    })
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.dataset.level === undefined ? 0 : LEVEL_WIDTHS[Number(this.dataset.level)]
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('keeps its loading placeholder out of sight for a quick answer', () => {
    const loaded = detail.data
    detail.data = undefined as unknown as typeof loaded
    try {
      const { container } = render(<StreamStatsHeader streamName="ORDERS" connectionId="c1" live speed={SPEED} />)
      expect(container.firstElementChild).toHaveClass('reveal-after-delay')
    } finally {
      detail.data = loaded
    }
  })

  it('shows full labels when they fit', () => {
    containerWidth = 800
    render(<StreamStatsHeader streamName="ORDERS" connectionId="conn-1" live speed={SPEED} />)

    expect(labels().map((el) => el?.textContent)).toEqual(['Messages', 'Consumers', 'Size', 'Messages/s', 'Bytes/s', 'Cluster'])
  })

  it('abbreviates labels and spells them out on hover when the full row does not fit', () => {
    containerWidth = 500
    render(<StreamStatsHeader streamName="ORDERS" connectionId="conn-1" live speed={SPEED} />)

    const shown = labels()
    expect(shown.map((el) => el?.textContent)).toEqual(['Msgs', 'Cons', 'Size', 'Msg/s', 'B/s', 'Cluster'])
    expect(shown[3]?.tagName).toBe('ABBR')
    expect(shown[3]?.getAttribute('title')).toBe('Messages/s')
  })

  it('drops throughput and cluster when even the abbreviations do not fit', () => {
    containerWidth = 350
    render(<StreamStatsHeader streamName="ORDERS" connectionId="conn-1" live speed={SPEED} />)

    expect(labels().map((el) => el?.textContent)).toEqual(['Msgs', 'Cons', 'Size', 'Msg/s'])
    expect(screen.getByTestId('stream-stats')).not.toHaveClass('flex-wrap')
  })

  it('refits before the next paint when its width changes', () => {
    const resized: Array<() => void> = []
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          resized.push(callback)
        }
        observe() {}
        disconnect() {}
      },
    )
    containerWidth = 800
    render(<StreamStatsHeader streamName="ORDERS" connectionId="conn-1" live speed={SPEED} />)

    containerWidth = 500
    vi.spyOn(console, 'error').mockImplementation(() => {})
    resized.forEach((callback) => callback())

    expect(labels()[0]?.textContent).toBe('Msgs')
    vi.unstubAllGlobals()
  })

  const rates = () => Array.from(screen.getByTestId('stream-stats').children).filter((el) => !el.hasAttribute('aria-hidden')).slice(3, 5)
  const values = () => rates().map((el) => el.lastElementChild?.textContent)

  it.each([
    [false, 'measured only while Realtime is on'],
    [true, 'shows after a few seconds'],
  ])('shows a dash and the reason instead of zero rates while nothing is measured (live %s)', async (live, reason) => {
    containerWidth = 800
    render(<StreamStatsHeader streamName="ORDERS" connectionId="conn-1" live={live} speed={null} />)
    expect(values()).toEqual(['—', '—'])

    fireEvent.mouseEnter(rates()[0].lastElementChild!.firstElementChild!)
    expect(await screen.findByRole('tooltip')).toHaveTextContent(reason)
  })

  it('keeps the fraction of a slow stream', () => {
    containerWidth = 800
    render(<StreamStatsHeader streamName="ORDERS" connectionId="conn-1" live speed={{ messages: 1.94, bytes: 1024 }} />)
    expect(values()).toEqual(['1.9', '1.00 KB/s'])
  })

  it('says the stream is offline and its numbers are from before', async () => {
    const withError = detail as typeof detail & { error?: unknown }
    withError.error = new ConnectError('stream is offline', Code.Unavailable)
    containerWidth = 800
    try {
      render(<StreamStatsHeader streamName="ORDERS" connectionId="conn-1" live speed={SPEED} />)

      fireEvent.mouseEnter(screen.getByText('Offline'))
      expect(await screen.findByRole('tooltip')).toHaveTextContent('from before it went offline')
    } finally {
      delete withError.error
    }
  })

  it('wraps as a last resort', () => {
    containerWidth = 200
    render(<StreamStatsHeader streamName="ORDERS" connectionId="conn-1" live speed={SPEED} />)

    expect(screen.getByTestId('stream-stats')).toHaveClass('flex-wrap')
  })
})
