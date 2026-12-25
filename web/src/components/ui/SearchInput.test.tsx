import { useCallback, useState } from 'react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAddressState } from '@/hooks/useAddressState'
import { act, fireEvent, render, screen, waitFor } from '@/test/utils'
import { SearchInput } from './SearchInput'

const PAUSE_MS = 200

const field = () => screen.getByRole<HTMLInputElement>('textbox')
const type = (value: string) => fireEvent.change(field(), { target: { value } })
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

describe('SearchInput', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  describe('with its text in the address', () => {
    function Page() {
      const [{ q }, setAddress] = useAddressState('q')
      const onSearch = useCallback((text: string) => setAddress({ q: text }), [setAddress])
      return <SearchInput value={q} onChange={onSearch} debounce={PAUSE_MS} suggestions={['orders.new']} />
    }
    function open(at = '/keys') {
      const router = createMemoryRouter([{ path: '/keys', element: <Page /> }], { initialEntries: ['/keys?q=first', at], initialIndex: 1 })
      render(<RouterProvider router={router} />)
      return router
    }

    it('keeps a key pressed while the address follows the text before it', async () => {
      vi.useRealTimers() // React draws the page between the timers only when they are real
      const router = open()
      type('a')
      // Set after the timer of the field, so it runs right after that one has sent "a" to the address.
      setTimeout(() => type('ab'), PAUSE_MS)
      await waitFor(() => expect(router.state.location.search).toBe('?q=ab'))
      expect(field().value).toBe('ab')
    })

    it('takes the text of Back and of a link, and drops what was not sent yet', async () => {
      const router = open('/keys?q=second')
      type('second and more')
      await act(() => router.navigate(-1))
      expect(field().value).toBe('first')
      await wait(PAUSE_MS * 2)
      expect(router.state.location.search).toBe('?q=first')

      await act(() => router.navigate('/keys?q=linked'))
      expect(field().value).toBe('linked')
      await act(() => router.navigate('/keys'))
      expect(field().value).toBe('')
    })

    it('takes a text of its own once more when it comes from elsewhere', async () => {
      const router = open()
      type('a')
      await wait(PAUSE_MS)
      type('ab')
      await wait(PAUSE_MS)
      await act(() => router.navigate('/keys?q=a'))
      expect(field().value).toBe('a')
    })

    it('clears at once, and sends a suggestion', async () => {
      const router = open('/keys?q=second')
      fireEvent.click(screen.getByRole('button', { name: 'Clear search' }))
      await wait(0)
      expect(field().value).toBe('')
      expect(router.state.location.search).toBe('')

      fireEvent.focus(field())
      fireEvent.click(screen.getByRole('button', { name: 'orders.new' }))
      await wait(PAUSE_MS)
      expect(field().value).toBe('orders.new')
      expect(router.state.location.search).toBe('?q=orders.new')
    })
  })

  it('keeps every key when two of its texts are on the way at once', async () => {
    const sent: string[] = []
    const { rerender } = render(<SearchInput value="" onChange={(text) => sent.push(text)} debounce={0} />)
    type('a')
    type('ab')
    type('abc')
    expect(sent).toEqual(['a', 'ab', 'abc'])

    rerender(<SearchInput value="a" onChange={(text) => sent.push(text)} debounce={0} />)
    expect(field().value).toBe('abc')
    rerender(<SearchInput value="abc" onChange={(text) => sent.push(text)} debounce={0} />)
    expect(field().value).toBe('abc')
    rerender(<SearchInput value="ab" onChange={(text) => sent.push(text)} debounce={0} />)
    expect(field().value).toBe('ab')
  })

  describe('on a page too slow to show every text', () => {
    const show = (value: string) => <SearchInput value={value} onChange={() => undefined} debounce={0} />

    it('takes a text from elsewhere that it had skipped', () => {
      const { rerender } = render(show(''))
      for (const text of ['o', '', 'o']) type(text)
      rerender(show('o'))
      rerender(show('')) // a link to the page without a search
      expect(field().value).toBe('')
    })

    it('keeps a key typed while an older text comes', () => {
      const { rerender } = render(show(''))
      for (const text of ['o', '', 'o', 'or']) type(text)
      for (const text of ['o', '', 'o', 'or']) {
        rerender(show(text))
        expect(field().value).toBe('or')
      }
    })
  })

  it('reports a pause in typing once, and nothing when it opens', async () => {
    const onChange = vi.fn()
    function Owner() {
      const [text, setText] = useState('')
      return <SearchInput value={text} onChange={(next) => { onChange(next); setText(next) }} debounce={PAUSE_MS} />
    }
    render(<Owner />)
    await wait(PAUSE_MS * 2)
    expect(onChange).not.toHaveBeenCalled()

    type('a')
    await wait(PAUSE_MS / 2)
    type('ab')
    await wait(PAUSE_MS * 2)
    expect(onChange.mock.calls).toEqual([['ab']])
  })
})
