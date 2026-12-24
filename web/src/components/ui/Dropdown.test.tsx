import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { Dropdown } from './Dropdown'

const options = [
  { value: 'relative', label: 'Relative' },
  { value: 'absolute', label: 'Absolute' },
  { value: 'iso', label: 'At most 25 msg/s' },
]

function nearScrollerBottom() {
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(66)
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.dataset.testid === 'scroller') return { top: 0, bottom: 705 } as DOMRect
    if (this.tagName === 'BUTTON') return { top: 660, bottom: 690 } as DOMRect
    return { top: 0, bottom: 0 } as DOMRect
  })
}

describe('Dropdown', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('opens upward when the scroll area has no room below it', () => {
    nearScrollerBottom()
    render(
      <div data-testid="scroller" style={{ overflowY: 'auto' }}>
        <Dropdown options={options} value="relative" label="Timestamps" />
      </div>,
    )

    fireEvent.click(screen.getByRole('combobox', { name: 'Timestamps' }))

    expect(screen.getByRole('listbox')).toHaveClass('bottom-full')
  })

  it('moves the highlight without scrolling the page', () => {
    const original = Element.prototype.scrollIntoView
    const scrollIntoView = vi.fn()
    Element.prototype.scrollIntoView = scrollIntoView
    render(<Dropdown options={options} value="relative" label="Timestamps" />)

    fireEvent.click(screen.getByRole('combobox', { name: 'Timestamps' }))
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'ArrowDown' })

    expect(scrollIntoView).not.toHaveBeenCalled()
    Element.prototype.scrollIntoView = original
  })

  describe('with the keyboard', () => {
    const sizes = ['25', '50', '100', '250'].map((value) => ({ value, label: value, disabled: value === '50' }))
    const setup = () => {
      const onChange = vi.fn()
      render(<Dropdown options={sizes} value="25" label="Page size" onChange={onChange} />)
      const field = screen.getByRole('combobox', { name: 'Page size' })
      const press = (...keys: string[]) => keys.forEach((key) => fireEvent.keyDown(field, { key }))
      const highlighted = () => document.getElementById(field.getAttribute('aria-activedescendant') ?? '')?.textContent
      return { onChange, press, highlighted }
    }

    it('opens on an arrow and passes over disabled options, around the ends', () => {
      const { press, highlighted } = setup()
      press('ArrowDown')
      expect(highlighted()).toBe('25')
      press('ArrowDown')
      expect(highlighted()).toBe('100')
      press('ArrowUp', 'ArrowUp')
      expect(highlighted()).toBe('250')
    })

    it('goes to the ends, and opens there too', () => {
      const { press, highlighted } = setup()
      press('End')
      expect(highlighted()).toBe('250')
      press('Home')
      expect(highlighted()).toBe('25')
    })

    it('finds options by their first characters', () => {
      const { onChange, press, highlighted } = setup()
      press('2')
      expect(highlighted()).toBe('250')
      press('5', '0', 'Enter')
      expect(onChange).toHaveBeenCalledWith('250')
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    })

    it('changes nothing on Escape', () => {
      const { onChange, press } = setup()
      press(' ', 'End', 'Escape')
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
      expect(onChange).not.toHaveBeenCalled()
    })
  })

  it('lets options be wider than the trigger', () => {
    render(<Dropdown options={options} value="relative" label="Timestamps" />)

    fireEvent.click(screen.getByRole('combobox', { name: 'Timestamps' }))

    expect(screen.getByRole('listbox')).toHaveClass('min-w-full', 'w-max')
  })
})
