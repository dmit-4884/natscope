import { useState } from 'react'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { Link, Outlet, RouterProvider, createMemoryRouter } from 'react-router-dom'
import { fireEvent, render, screen, waitFor } from '@/test/utils'
import { UnsavedChangesProvider } from './UnsavedChangesProvider'
import { useLeave, useUnsavedChanges } from './unsavedChanges'

const action = vi.fn()

function EditPage() {
  const [text, setText] = useState('')
  const release = useUnsavedChanges(text !== '')
  const leave = useLeave()
  return (
    <>
      <input aria-label="Text" value={text} onChange={(e) => setText(e.target.value)} />
      <Link to="/other">Other page</Link>
      <Link to="/other" onClick={release}>
        Save and go
      </Link>
      <button type="button" onClick={() => leave(action)}>
        Switch
      </button>
    </>
  )
}

function renderEditPage() {
  action.mockClear()
  const router = createMemoryRouter(
    [
      {
        element: (
          <UnsavedChangesProvider>
            <Outlet />
          </UnsavedChangesProvider>
        ),
        children: [
          { path: '/edit', element: <EditPage /> },
          { path: '/other', element: <p>Other</p> },
        ],
      },
    ],
    { initialEntries: ['/edit'] },
  )
  render(<RouterProvider router={router} />)
}
const type = () => fireEvent.change(screen.getByLabelText('Text'), { target: { value: 'typed' } })
const question = () => screen.findByRole('dialog', { name: 'Discard unsaved changes' })

describe('unsaved changes', () => {
  // The router builds a Request per navigation, and the one of Node refuses the AbortSignal of jsdom.
  beforeAll(() => {
    const NodeRequest = globalThis.Request
    vi.stubGlobal(
      'Request',
      class extends NodeRequest {
        constructor(input: RequestInfo | URL, init?: RequestInit) {
          super(input, { ...init, signal: undefined })
        }
      },
    )
  })
  afterAll(() => {
    vi.unstubAllGlobals()
  })

  it('lets a clean page go without a question', async () => {
    renderEditPage()
    fireEvent.click(screen.getByText('Other page'))
    expect(await screen.findByText('Other')).toBeInTheDocument()
  })

  it('keeps the page and its input until the user discards them', async () => {
    renderEditPage()
    type()
    fireEvent.click(screen.getByText('Other page'))

    await question()
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.getByLabelText('Text')).toHaveValue('typed')

    fireEvent.click(screen.getByText('Other page'))
    await question()
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
    expect(await screen.findByText('Other')).toBeInTheDocument()
  })

  it('asks before an action that ends the page without a navigation', async () => {
    renderEditPage()
    type()
    fireEvent.click(screen.getByText('Switch'))

    await question()
    expect(action).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
    expect(action).toHaveBeenCalledTimes(1)
  })

  it('asks before the tab is closed', () => {
    renderEditPage()
    const close = () => {
      const event = new Event('beforeunload', { cancelable: true })
      window.dispatchEvent(event)
      return event.defaultPrevented
    }
    expect(close()).toBe(false)
    type()
    expect(close()).toBe(true)
  })

  it('does not ask after a save lifted the guard', async () => {
    renderEditPage()
    type()
    fireEvent.click(screen.getByText('Save and go'))
    expect(await screen.findByText('Other')).toBeInTheDocument()
  })
})
