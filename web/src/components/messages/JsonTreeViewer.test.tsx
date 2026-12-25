import { afterEach, describe, expect, it, vi } from 'vitest'
import { useLayoutEffect } from 'react'
import { fireEvent, render, screen, waitFor } from '@/test/utils'
import JsonTreeViewer from './JsonTreeViewer'

describe('JsonTreeViewer', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('shows new data expanded in its first frame', () => {
    const frames: string[] = []
    function Frame({ data }: { data: unknown }) {
      useLayoutEffect(() => {
        frames.push(document.body.textContent ?? '')
      })
      return <JsonTreeViewer data={data} title="Decoded" />
    }

    const view = render(<Frame data={{ name: 'first' }} />)
    frames.length = 0
    view.rerender(<Frame data={{ name: 'second', tags: ['inner-tag'] }} />)

    expect(frames[0]).toContain('inner-tag')
  })

  it('puts only the rows around the visible part of a long array in the document', () => {
    // The list reads the height of its scroller from one and the height of a row from the other.
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(384)
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(24)
    render(<JsonTreeViewer data={Array.from({ length: 20_000 }, (_, i) => ({ id: i, name: `item ${i}` }))} />)

    expect(screen.getByText('Array (20000)')).toBeInTheDocument()
    expect(document.querySelectorAll('*').length).toBeLessThan(3_000)
  })

  it('walks through the matches with Enter and Shift+Enter', async () => {
    render(<JsonTreeViewer data={{ a: 'needle one', b: { c: 'hay', d: 'needle two' } }} />)
    const search = screen.getByPlaceholderText('Search...')
    fireEvent.change(search, { target: { value: 'needle' } })

    await waitFor(() => expect(screen.getByTestId('json-matches')).toHaveTextContent('1/2'))
    fireEvent.keyDown(search, { key: 'Enter' })
    expect(screen.getByTestId('json-matches')).toHaveTextContent('2/2')
    fireEvent.keyDown(search, { key: 'Enter', shiftKey: true })
    expect(screen.getByTestId('json-matches')).toHaveTextContent('1/2')
  })

  it('collapses and expands nested nodes and JSON kept in a string', () => {
    render(<JsonTreeViewer data={{ nested: '{"inner":1}' }} />)
    expect(screen.getByText('inner')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Collapse all' }))
    expect(screen.queryByText('inner')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Expand' }))
    expect(screen.getByText('inner')).toBeInTheDocument()
  })
})
