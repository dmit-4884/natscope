import { useEffect } from 'react'
import { createBrowserRouter, RouterProvider, useLocation, useSearchParams } from 'react-router-dom'
import { afterEach, expect, it } from 'vitest'
import { act, render, screen } from '@/test/utils'
import { isCurrentAddress } from './isCurrentAddress'

afterEach(() => window.history.replaceState(null, '', '/'))

it('leaves the address alone once Back was quicker than the page', async () => {
  let isAhead: boolean | undefined
  let isAfterwards: boolean | undefined
  function Opened() {
    const location = useLocation()
    const [params] = useSearchParams()
    useEffect(() => {
      isAhead ??= isCurrentAddress(location)
      window.history.replaceState({ key: 'the page before' }, '', '/list?q=orders')
      isAfterwards ??= isCurrentAddress(location)
    }, [location])
    return <p>{params.get('open')}</p>
  }
  const router = createBrowserRouter([{ path: '/', element: null }, { path: '/list', element: null }, { path: '/opened', element: <Opened /> }])
  render(<RouterProvider router={router} />)
  await act(() => router.navigate('/opened?open=one'))
  expect(screen.getByText('one')).toBeInTheDocument()
  expect(isAhead).toBe(true)
  expect(isAfterwards).toBe(false)
  router.dispose()
})
