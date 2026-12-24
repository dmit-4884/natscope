import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Suspense } from 'react'
import { render, screen } from '@/test/utils'
import { ErrorBoundary } from './ErrorBoundary'
import { lazyPage } from './lazyPage'

function Broken(): never {
  throw new Error('undefined is not a function')
}

describe('ErrorBoundary', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('keeps what stands around the failed part and goes on with another page', () => {
    const page = (resetKey: string) => (
      <>
        <header>menu</header>
        <ErrorBoundary resetKey={resetKey}>{resetKey === '/a' ? <Broken /> : <p>page b</p>}</ErrorBoundary>
      </>
    )
    const { rerender } = render(page('/a'))
    expect(screen.getByText('menu')).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('undefined is not a function')

    rerender(page('/b'))
    expect(screen.getByText('page b')).toBeInTheDocument()
  })

  it('offers a reload for a part that did not load, and tries it again with the next page', async () => {
    const load = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch dynamically imported module: /assets/Page.js'))
      .mockResolvedValue({ default: () => <p>editor</p> })
    const Page = lazyPage(load)
    const page = (resetKey: string) => (
      <ErrorBoundary resetKey={resetKey}>
        <Suspense>{resetKey === '/list' ? <p>list</p> : <Page />}</Suspense>
      </ErrorBoundary>
    )
    const { rerender } = render(page('/a'))
    expect(await screen.findByText('This page did not load')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Reload page' })).toBeInTheDocument()

    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()

    rerender(page('/list'))
    rerender(page('/b'))
    expect(await screen.findByText('editor')).toBeInTheDocument()
  })
})
