import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useState } from 'react'
import { act, fireEvent, render, screen } from '@/test/utils'
import { DestructiveConfirm } from './DestructiveConfirm'

function Page({ action }: { action: () => Promise<void> }) {
  const [isOpen, setIsOpen] = useState(true)
  return (
    <DestructiveConfirm
      isOpen={isOpen}
      title="Delete stream"
      description="Gone for good"
      onCancel={() => setIsOpen(false)}
      onConfirm={() => action().finally(() => setIsOpen(false))}
    />
  )
}

const dialog = () => screen.queryByRole('dialog')
const button = (name: string) => screen.getByRole('button', { name })

describe('DestructiveConfirm', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('closes on Cancel, Escape and a click on the backdrop before it is confirmed', () => {
    for (const close of [
      () => fireEvent.click(button('Cancel')),
      () => fireEvent.keyDown(document, { key: 'Escape' }),
      () => fireEvent.click(document.querySelector('[data-backdrop]')!),
    ]) {
      const { unmount } = render(<Page action={vi.fn()} />)
      close()
      expect(dialog()).not.toBeInTheDocument()
      unmount()
    }
  })

  it('stays while the action runs, says for how long, and closes with its end', async () => {
    let finish = () => {}
    const action = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)))
    render(<Page action={action} />)
    fireEvent.click(button('Delete'))

    fireEvent.click(button('Cancel'))
    fireEvent.click(button('Close modal'))
    fireEvent.keyDown(document, { key: 'Escape' })
    fireEvent.click(document.querySelector('[data-backdrop]')!)
    fireEvent.click(button('Delete'))
    expect(dialog()).toBeInTheDocument()
    expect(action).toHaveBeenCalledTimes(1)

    act(() => void vi.advanceTimersByTime(3_000))
    expect(screen.getByRole('status')).toHaveTextContent('cannot be taken back')
    expect(screen.getByText('3 s so far')).toBeInTheDocument()

    await act(async () => finish())
    expect(dialog()).not.toBeInTheDocument()
  })

  it('lets go of a request that never ends', () => {
    render(<Page action={() => new Promise(() => {})} />)
    fireEvent.click(button('Delete'))
    act(() => void vi.advanceTimersByTime(20_000))

    fireEvent.click(screen.getByRole('button', { name: /Close and let it finish/ }))
    expect(dialog()).not.toBeInTheDocument()
  })
})
