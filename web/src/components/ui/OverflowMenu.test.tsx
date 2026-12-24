import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@/test/utils'
import { OverflowMenu } from './OverflowMenu'

function nearScrollerBottom(trigger: string) {
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(120)
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.dataset.testid === 'scroller') return { top: 0, bottom: 705 } as DOMRect
    if (this.querySelector(`button[aria-label="${trigger}"]`)) return { top: 660, bottom: 690 } as DOMRect
    return { top: 0, bottom: 0 } as DOMRect
  })
}

describe('OverflowMenu', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('opens upward when the scroll area has no room below it', () => {
    nearScrollerBottom('More actions')
    render(
      <div data-testid="scroller" style={{ overflowY: 'auto' }}>
        <OverflowMenu items={[{ label: 'Export', onSelect: vi.fn() }]} />
      </div>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'More actions' }))

    expect(screen.getByRole('menu')).toHaveClass('bottom-full')
  })

  describe('with the keyboard', () => {
    const setup = () => {
      const actions = { edit: vi.fn(), clear: vi.fn(), remove: vi.fn() }
      render(
        <OverflowMenu
          items={[
            { label: 'Delete', destructive: true, onSelect: actions.remove },
            { label: 'Edit', onSelect: actions.edit },
            { label: 'Clear', onSelect: actions.clear },
            { label: 'Export', disabled: true, onSelect: vi.fn() },
          ]}
        />,
      )
      const button = screen.getByRole('button', { name: 'More actions' })
      const press = (key: string) => fireEvent.keyDown(document.activeElement!, { key })
      button.focus()
      return { ...actions, button, press, focused: () => document.activeElement?.textContent }
    }

    it('moves the focus into the menu and through its items', () => {
      const { button, press, focused } = setup()
      fireEvent.click(button)
      expect(focused()).toBe('Edit')
      press('ArrowDown')
      press('ArrowDown')
      expect(focused()).toBe('Delete')
      press('ArrowDown')
      expect(focused()).toBe('Edit')
      press('End')
      expect(focused()).toBe('Delete')
      press('c')
      expect(focused()).toBe('Clear')
    })

    it('opens at the end on ArrowUp', () => {
      const { press, focused } = setup()
      press('ArrowUp')
      expect(focused()).toBe('Delete')
    })

    it('gives the focus back to the button', () => {
      const { button, press, edit } = setup()
      fireEvent.click(button)
      press('Escape')
      expect(screen.queryByRole('menu')).not.toBeInTheDocument()
      expect(button).toHaveFocus()

      fireEvent.click(button)
      fireEvent.click(document.activeElement!)
      expect(edit).toHaveBeenCalledTimes(1)
      expect(button).toHaveFocus()
    })
  })
})
