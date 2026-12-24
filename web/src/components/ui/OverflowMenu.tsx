import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import Tooltip from '@/components/common/Tooltip'
import { DotsHorizontalIcon } from './icons'
import { usePopupPlacement } from './popupPlacement'
import { useListKeys } from './useListKeys'

export interface OverflowMenuItem {
  label: string
  onSelect: () => void
  destructive?: boolean
  icon?: ReactNode
  disabled?: boolean
  selected?: boolean
}

interface OverflowMenuProps {
  items: OverflowMenuItem[]
  label?: string
  className?: string
  icon?: ReactNode
  highlighted?: boolean
}

/** A menu button: https://www.w3.org/WAI/ARIA/apg/patterns/menu-button/ */
export function OverflowMenu({ items, label = 'More actions', className = '', icon, highlighted = false }: OverflowMenuProps) {
  const [open, setOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const placement = usePopupPlacement(open, containerRef, menuRef)
  const menuId = useId()

  // In the order they are shown: the destructive ones stand last.
  const shown = [...items].sort((a, b) => Number(!!a.destructive) - Number(!!b.destructive))
  const { highlighted: focused, setHighlighted: setFocused, move, first, last } = useListKeys(shown)

  useEffect(() => {
    if (open) menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]')[focused]?.focus()
  }, [open, focused])

  useEffect(() => {
    if (!open) return
    const onMouseDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onMouseDown)
    return () => document.removeEventListener('mousedown', onMouseDown)
  }, [open])

  const openAt = (index: number) => {
    setFocused(index)
    setOpen(true)
  }

  const close = () => {
    setOpen(false)
    triggerRef.current?.focus()
  }

  const onTriggerKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    openAt(event.key === 'ArrowDown' ? first() : last())
  }

  const onMenuKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      close()
    } else if (event.key === 'Tab') {
      // From the button on, as the menu itself is no stop.
      close()
    } else if (move(event) !== null) {
      event.preventDefault()
    }
  }

  const renderItem = (item: OverflowMenuItem, index: number) => (
    <button
      key={item.label}
      type="button"
      role="menuitem"
      tabIndex={-1}
      disabled={item.disabled}
      aria-current={item.selected ? 'page' : undefined}
      onMouseEnter={() => !item.disabled && setFocused(index)}
      onClick={() => {
        // The focus goes back first: a dialog the item opens returns it to where it was.
        close()
        item.onSelect()
      }}
      className={`w-full px-3 py-2 text-sm text-left flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed focus:outline-none ${
        item.destructive
          ? 'text-status-error-text hover:bg-status-error-bg focus:bg-status-error-bg'
          : item.selected
            ? 'text-accent font-medium hover:bg-surface-secondary focus:bg-surface-hover'
            : 'text-content-primary hover:bg-surface-secondary focus:bg-surface-hover'
      } ${item.destructive && index > 0 && !shown[index - 1].destructive ? 'border-t border-border' : ''}`}
    >
      {item.icon && <span className="w-4 h-4 shrink-0" aria-hidden="true">{item.icon}</span>}
      {item.label}
    </button>
  )

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      <Tooltip content={label}>
        <button
          ref={triggerRef}
          type="button"
          onClick={() => (open ? close() : openAt(first()))}
          onKeyDown={onTriggerKeyDown}
          aria-label={label}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-controls={open ? menuId : undefined}
          className={`p-2 rounded-md transition-colors ${
            highlighted
              ? 'text-accent bg-accent-light hover:bg-accent-muted'
              : 'text-content-tertiary hover:text-content-primary hover:bg-surface-tertiary'
          }`}
        >
          {icon ?? <DotsHorizontalIcon className="w-4 h-4" />}
        </button>
      </Tooltip>
      {open && (
        <div
          ref={menuRef}
          id={menuId}
          role="menu"
          aria-label={label}
          tabIndex={-1}
          onKeyDown={onMenuKeyDown}
          style={{ maxHeight: placement?.maxHeight }}
          className={`absolute right-0 w-48 bg-surface-primary border border-border rounded-lg shadow-dropdown z-dropdown overflow-y-auto focus:outline-none ${
            placement?.side === 'above' ? 'bottom-full mb-1' : 'top-full mt-1'
          }`}
        >
          {shown.map(renderItem)}
        </div>
      )}
    </div>
  )
}
