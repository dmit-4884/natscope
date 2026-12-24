import { describe, expect, it } from 'vitest'
import type { ReactNode } from 'react'
import { act, renderHook } from '@testing-library/react'
import { createMemoryRouter, RouterProvider, useLocation, useNavigate } from 'react-router-dom'
import { useAddressState } from './useAddressState'

function setup(address: string) {
  let page: ReactNode = null
  const router = createMemoryRouter([{ path: '/keys', element: <Slot /> }, { path: '/settings', element: <p>settings</p> }], { initialEntries: [address] })
  function Slot() {
    return <>{page}</>
  }
  const view = renderHook(
    () => {
      const [values, set] = useAddressState('key', 'q')
      return { values, set, search: useLocation().search, navigate: useNavigate() }
    },
    {
      wrapper: ({ children }) => {
        page = children
        return <RouterProvider router={router} />
      },
    },
  )
  return { ...view, router }
}

describe('useAddressState', () => {
  it('reads the address and leaves the rest of it alone', () => {
    const { result } = setup('/keys?key=a%2Fb&subject=x')
    expect(result.current.values).toEqual({ key: 'a/b', q: '' })
    act(() => result.current.set({ key: '', q: 'orders.>' }))
    expect(result.current.values).toEqual({ key: '', q: 'orders.>' })
    expect(result.current.search).toBe('?subject=x&q=orders.%3E')
  })

  it('adds up calls in a row and keeps the setter', () => {
    const { result } = setup('/keys')
    const { set } = result.current
    act(() => {
      set({ key: 'a' })
      set({ q: 'b' })
    })
    expect(result.current.values).toEqual({ key: 'a', q: 'b' })
    expect(result.current.set).toBe(set)
  })

  it('makes no entry in the history, so Back leaves the page and brings its state back', async () => {
    const { result, router } = setup('/keys')
    act(() => result.current.set({ key: 'a' }))
    act(() => result.current.set({ key: 'b' }))
    const { set } = result.current
    await act(() => router.navigate('/settings'))
    act(() => set({ key: 'late' }))
    expect(router.state.location).toMatchObject({ pathname: '/settings', search: '' })
    await act(() => router.navigate(-1))
    expect(router.state.location).toMatchObject({ pathname: '/keys', search: '?key=b' })
  })
})
