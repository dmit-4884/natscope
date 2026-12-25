import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { act, fireEvent, render, screen } from '@/test/utils'
import type { StreamRelationEdge, StreamRelations } from '@/types/nats'
import { layoutGraph, neighborhood } from './graph'
import { RelationsCanvas } from './RelationsCanvas'

const WIDTH = 1200
const HEIGHT = 700

function hub(sources: number): StreamRelations {
  const names = Array.from({ length: sources }, (_, i) => `MANY_${String(i).padStart(3, '0')}`)
  const edges = names.map((from): StreamRelationEdge => ({
    kind: 'source',
    from,
    to: 'HUB',
    state: { lag: 0, active_ns: 1, error: from === 'MANY_007' ? 'stream not found' : undefined },
  }))
  return { nodes: ['HUB', ...names].map((id) => ({ id, name: id, kind: 'stream' })), edges }
}

function mockSize(width: number, height: number) {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width, height } as DOMRect)
}

function renderHub(sources: number) {
  mockSize(WIDTH, HEIGHT)
  const layout = layoutGraph(neighborhood(hub(sources), 'HUB', 1, new Set()))
  render(
    <MemoryRouter>
      <RelationsCanvas layout={layout} rootId="HUB" fitKey="HUB" hidden={new Set()} onToggleKind={vi.fn()} />
    </MemoryRouter>,
  )
  const view = () => {
    const [, x, y, k] = /translate\((.+)px, (.+)px\) scale\((.+)\)/.exec(
      (screen.getByTestId('relations-canvas').firstElementChild as HTMLElement).style.transform,
    )!.map(Number)
    return { x, y, k }
  }
  return { layout, view }
}

describe('RelationsCanvas with many streams', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('fits all of them into view', () => {
    const { layout, view } = renderHub(40)
    const { y, k } = view()
    expect(y).toBeGreaterThanOrEqual(0)
    expect(y + layout.height * k).toBeLessThanOrEqual(HEIGHT)
  })

  it('zooms in from a fit below the least zoom without a jump', () => {
    const { view } = renderHub(80)
    const before = view().k
    expect(before).toBeLessThan(0.2)
    fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }))
    expect(view().k).toBe(before)
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
    expect(view().k).toBeCloseTo(before * 1.25)
  })

  it('finds a stream by its name, the broken ones first, and brings it to the middle', async () => {
    const { layout, view } = renderHub(40)
    fireEvent.click(screen.getByRole('button', { name: /Find a stream/ }))
    const options = await screen.findAllByRole('option')
    expect(options[0]).toHaveTextContent('MANY_007 · error')

    fireEvent.click(screen.getByRole('option', { name: 'MANY_031' }))
    const box = layout.nodes.find((b) => b.node.id === 'MANY_031')!
    const { x, y, k } = view()
    expect(k).toBe(1)
    expect(x + (box.x + 124) * k).toBeCloseTo(WIDTH / 2)
    expect(y + (box.y + 50) * k).toBeCloseTo(HEIGHT / 2)
  })

  it('needs no search among a few', () => {
    renderHub(3)
    expect(screen.queryByTestId('relations-find')).not.toBeInTheDocument()
  })
})

describe('RelationsCanvas in a window that changes', () => {
  let report: (size: { width: number; height: number }) => void

  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: ResizeObserverCallback) {
        report = (size) => {
          mockSize(size.width, size.height)
          act(() => callback([{ contentRect: size } as ResizeObserverEntry], this as unknown as ResizeObserver))
        }
      }
      observe() {}
      disconnect() {}
    })
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  const middle = ({ layout, view }: ReturnType<typeof renderHub>) => {
    const { x, y, k } = view()
    return [x + (layout.width * k) / 2, y + (layout.height * k) / 2].map(Math.round)
  }

  it('centers the graph when the window changed before the first report of the observer', () => {
    const hub = renderHub(3)
    expect(middle(hub)).toEqual([600, 350])
    report({ width: 1600, height: 900 })
    expect(middle(hub)).toEqual([800, 450])
    report({ width: 1000, height: 600 })
    expect(middle(hub)).toEqual([500, 300])
  })

  it('keeps what the user moved where it was from the middle', () => {
    const hub = renderHub(3)
    fireEvent.keyDown(screen.getByTestId('relations-canvas'), { key: 'ArrowLeft' })
    expect(middle(hub)).toEqual([660, 350])
    report({ width: 1600, height: 900 })
    expect(middle(hub)).toEqual([860, 450])
  })
})
