import { useState, useRef, useEffect, useId, type KeyboardEvent } from 'react'
import { cn } from '@/utils/cn'
import { ChevronDownIcon } from './icons'
import { scrollWithin, usePopupPlacement } from './popupPlacement'
import { useListKeys } from './useListKeys'

interface DropdownOption {
  value: string
  label: string
  disabled?: boolean
  /** Optional icon to show before label */
  icon?: React.ReactNode
  /** Optional element to show at the right side */
  rightElement?: React.ReactNode
}

export interface DropdownProps {
  /** Dropdown options */
  options: DropdownOption[]
  /** Selected value */
  value?: string
  /** Placeholder text */
  placeholder?: string
  /** Disabled state */
  disabled?: boolean
  /** Loading state */
  loading?: boolean
  /** Error state */
  error?: boolean
  /** Size variant */
  size?: 'sm' | 'md' | 'lg'
  /** Change handler */
  onChange?: (value: string) => void
  /** Select handler (alternative to onChange, gets value string) */
  onSelect?: (value: string) => void
  /** Dropdown alignment */
  align?: 'left' | 'right'
  label?: string
  /** Additional class name */
  className?: string
  /** id applied to the trigger button — lets a <label htmlFor> reference it */
  id?: string
}

const sizeStyles = {
  sm: 'px-2 py-1.5 text-xs',
  md: 'px-3 py-2 text-sm',
  lg: 'px-4 py-3 text-base',
}

const optionSizeStyles = {
  sm: 'px-2 py-1.5 text-xs',
  md: 'px-3 py-2 text-sm',
  lg: 'px-4 py-3 text-base',
}

export function Dropdown({
  options,
  value,
  placeholder = 'Select...',
  disabled = false,
  loading = false,
  error = false,
  size = 'md',
  onChange,
  onSelect,
  align = 'left',
  label,
  className,
  id,
}: DropdownProps) {
  const [isOpen, setIsOpen] = useState(false)
  const { highlighted, setHighlighted, move, first } = useListKeys(options)
  const containerRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const placement = usePopupPlacement(isOpen && options.length > 0, triggerRef, listRef)

  const uid = useId()
  const listboxId = `${uid}-listbox`
  const optionId = (index: number) => `${uid}-option-${index}`

  const selectedIndex = options.findIndex((opt) => opt.value === value)
  const selectedOption = options[selectedIndex]

  // Close on outside click
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false)
      }
    }

    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  // Scroll highlighted option into view
  useEffect(() => {
    if (isOpen && highlighted >= 0 && listRef.current) {
      const highlightedElement = listRef.current.children[highlighted] as HTMLElement | undefined
      if (highlightedElement) scrollWithin(listRef.current, highlightedElement)
    }
  }, [highlighted, isOpen])

  const open = () => {
    setIsOpen(true)
    setHighlighted(selectedIndex >= 0 ? selectedIndex : first())
  }

  const select = (option: DropdownOption | undefined) => {
    if (option?.disabled) return
    setIsOpen(false)
    if (!option) return
    onChange?.(option.value)
    onSelect?.(option.value)
  }

  // The keys of a select-only combobox: https://www.w3.org/WAI/ARIA/apg/patterns/combobox/
  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Tab') {
      if (isOpen) select(options[highlighted])
      return
    }
    if (event.key === 'Escape') {
      // Used up here, so a dialog around the list stays.
      if (isOpen) event.preventDefault()
      setIsOpen(false)
      return
    }
    const opens = !isOpen && (event.key === 'ArrowDown' || event.key === 'ArrowUp')
    const next = opens ? null : move(event, isOpen ? highlighted : selectedIndex)
    if (next === null && !opens && event.key !== 'Enter' && event.key !== ' ') return
    event.preventDefault()
    if (next !== null) setIsOpen(true)
    else if (isOpen) select(options[highlighted])
    else open()
  }

  return (
    <div
      ref={containerRef}
      className={cn('relative', className)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) {
          setIsOpen(false)
        }
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        id={id}
        role="combobox"
        onClick={() => (isOpen ? setIsOpen(false) : open())}
        onKeyDown={handleKeyDown}
        // Firefox presses the button on this event whatever became of the first one.
        onKeyUp={(event) => event.key === ' ' && event.preventDefault()}
        disabled={disabled || loading}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-controls={isOpen ? listboxId : undefined}
        aria-activedescendant={isOpen && highlighted >= 0 ? optionId(highlighted) : undefined}
        aria-label={label}
        className={cn(
          'w-full flex items-center justify-between rounded-md border bg-surface-primary text-left',
          'transition-colors duration-150',
          'focus:outline-none focus:ring-2 focus:ring-border-focus focus:border-border-focus',
          'disabled:bg-surface-tertiary disabled:text-content-tertiary disabled:cursor-not-allowed',
          error
            ? 'border-status-error-border focus:ring-status-error-border focus:border-status-error-border'
            : 'border-border-strong hover:border-gray-400',
          sizeStyles[size]
        )}
      >
        <span className={cn('truncate', !selectedOption && 'text-content-tertiary')}>
          {loading ? 'Loading...' : selectedOption?.label || placeholder}
        </span>
        <ChevronDownIcon
          className={cn('w-4 h-4 ml-2 text-content-muted transition-transform flex-shrink-0', isOpen && 'rotate-180')}
        />
      </button>

      {isOpen && options.length > 0 && (
        <ul
          ref={listRef}
          id={listboxId}
          role="listbox"
          aria-label={label ?? placeholder}
          // Options aren't focusable; a plain mousedown would shift focus off
          // the trigger and fire onBlur before the click lands, closing the list.
          onMouseDown={(e) => e.preventDefault()}
          style={{ maxHeight: placement?.maxHeight }}
          className={cn(
            'absolute z-50 min-w-full w-max max-w-[20rem] bg-surface-primary border border-border rounded-md shadow-lg',
            'max-h-60 overflow-auto',
            'py-1',
            placement?.side === 'above' ? 'bottom-full mb-1' : 'mt-1',
            align === 'right' ? 'right-0' : 'left-0'
          )}
        >
          {options.map((option, index) => (
            <li
              key={option.value}
              id={optionId(index)}
              role="option"
              aria-selected={option.value === value}
              aria-disabled={option.disabled || undefined}
              onClick={() => select(option)}
              onMouseEnter={() => setHighlighted(index)}
              className={cn(
                'cursor-pointer transition-colors flex items-center gap-2',
                optionSizeStyles[size],
                option.disabled && 'text-content-tertiary cursor-not-allowed',
                !option.disabled && highlighted === index && 'bg-accent-light',
                !option.disabled && option.value === value && 'bg-accent-muted text-blue-900 font-medium',
                !option.disabled && option.value !== value && highlighted !== index && 'hover:bg-surface-secondary'
              )}
            >
              {option.icon && <span className="flex-shrink-0">{option.icon}</span>}
              <span className="flex-1 truncate">{option.label}</span>
              {option.rightElement && <span className="flex-shrink-0 ml-2">{option.rightElement}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

Dropdown.displayName = 'Dropdown'
