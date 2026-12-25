import { fireEvent, render, screen } from '@testing-library/react'
import { useRef } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { useClickOutside } from './useClickOutside'

function Menu({ isOpen, close }: { isOpen: boolean; close: () => void }) {
  const button = useRef<HTMLButtonElement>(null)
  const popup = useRef<HTMLDivElement>(null)
  useClickOutside(isOpen, close, button, popup)
  return (
    <>
      <button ref={button}>open</button>
      <div ref={popup}>
        <span>item</span>
      </div>
      <p>elsewhere</p>
    </>
  )
}

describe('useClickOutside', () => {
  it('closes on a press outside of all the elements', () => {
    const close = vi.fn()
    render(<Menu isOpen close={close} />)
    fireEvent.mouseDown(screen.getByText('open'))
    fireEvent.mouseDown(screen.getByText('item'))
    expect(close).not.toHaveBeenCalled()
    fireEvent.mouseDown(screen.getByText('elsewhere'))
    expect(close).toHaveBeenCalledOnce()
  })

  it('leaves a closed menu alone and calls the latest callback', () => {
    const first = vi.fn()
    const second = vi.fn()
    const { rerender } = render(<Menu isOpen={false} close={first} />)
    fireEvent.mouseDown(screen.getByText('elsewhere'))
    rerender(<Menu isOpen close={first} />)
    rerender(<Menu isOpen close={second} />)
    fireEvent.mouseDown(screen.getByText('elsewhere'))
    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalledOnce()
  })
})
