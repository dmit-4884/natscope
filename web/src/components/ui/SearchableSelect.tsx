import { useState, useRef, useEffect, useId, useMemo } from 'react'
import { cn } from '@/utils/cn'
import { holdsText } from '@/utils/holdsText'
import { ChevronDownIcon, CheckIcon } from './icons'
import { scrollWithin, usePopupPlacement } from './popupPlacement'
import { useListKeys } from './useListKeys'

export interface SearchableSelectOption {
  value: string
  label: string
  /** More text the search looks through, such as the full name of what the label shortens. */
  keywords?: string
  disabled?: boolean
}

export interface SearchableSelectProps {
  /** Dropdown options */
  options: SearchableSelectOption[]
  /** Selected value */
  value?: string
  /** Placeholder text */
  placeholder?: string
  /** Search placeholder */
  searchPlaceholder?: string
  /** Disabled state */
  disabled?: boolean
  /** Loading state */
  loading?: boolean
  /** Error state */
  error?: boolean
  /** Change handler */
  onChange?: (value: string) => void
  /** The accessible name; a visible <label> goes with `id` instead. */
  label?: string
  id?: string
  /** Additional class name */
  className?: string
}

export function SearchableSelect({
  options,
  value,
  placeholder = 'Select...',
  searchPlaceholder = 'Search...',
  disabled = false,
  loading = false,
  error = false,
  onChange,
  label,
  id,
  className,
}: SearchableSelectProps) {
  const [isOpen, setIsOpen] = useState(false)
  const [search, setSearch] = useState('')
  const containerRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const popupRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const placement = usePopupPlacement(isOpen, triggerRef, popupRef)

  const uid = useId()
  const listboxId = `${uid}-listbox`
  const valueId = `${uid}-value`
  const optionId = (index: number) => `${uid}-option-${index}`

  const selectedOption = options.find((opt) => opt.value === value)

  // Filter options by search
  const filteredOptions = useMemo(() => {
    return options.filter((opt) => holdsText(search, opt.label, opt.keywords))
  }, [options, search])

  const { highlighted, setHighlighted, move } = useListKeys(filteredOptions)

  // Close on outside click
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false)
        setSearch('')
      }
    }

    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  // Focus input when opened
  useEffect(() => {
    if (isOpen && inputRef.current) {
      inputRef.current.focus()
    }
  }, [isOpen])

  // Reset highlighted index when filtered options change
  const firstIndex = filteredOptions.findIndex((option) => !option.disabled)
  useEffect(() => {
    setHighlighted(firstIndex)
  }, [firstIndex, filteredOptions.length, setHighlighted])

  /** Closes the list; the keyboard goes on from the field, as the search field is gone. */
  const close = () => {
    setIsOpen(false)
    setSearch('')
    triggerRef.current?.focus()
  }

  // Letters, Home and End belong to the text of the search field.
  const handleKeyDown = (event: React.KeyboardEvent) => {
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowUp':
        event.preventDefault()
        move(event)
        break
      case 'Enter':
        event.preventDefault()
        if (filteredOptions[highlighted] && !filteredOptions[highlighted].disabled) handleSelect(filteredOptions[highlighted].value)
        break
      case 'Escape':
        event.preventDefault()
        close()
        break
      case 'Tab':
        // The browser goes on from the field to the control after it.
        close()
        break
    }
  }

  // Scroll highlighted option into view
  useEffect(() => {
    if (isOpen && highlighted >= 0 && listRef.current) {
      const highlightedElement = listRef.current.children[highlighted] as HTMLElement | undefined
      if (highlightedElement) scrollWithin(listRef.current, highlightedElement)
    }
  }, [highlighted, isOpen])

  const handleToggle = () => {
    if (!disabled && !loading) {
      setIsOpen(!isOpen)
      if (isOpen) {
        setSearch('')
      }
    }
  }

  const handleSelect = (optionValue: string) => {
    onChange?.(optionValue)
    close()
  }

  return (
    <div ref={containerRef} className={cn('relative', className)}>
      {/* Trigger button */}
      <button
        ref={triggerRef}
        id={id}
        type="button"
        onClick={handleToggle}
        disabled={disabled || loading}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-controls={isOpen ? listboxId : undefined}
        // A label alone would hide from a screen reader what is chosen.
        aria-label={label}
        aria-describedby={label || id ? valueId : undefined}
        className={cn(
          'w-full flex items-center justify-between px-3 py-2 text-sm rounded-lg border bg-surface-primary text-left',
          'transition-colors duration-150',
          'focus:outline-none focus:ring-2 focus:ring-border-focus focus:border-border-focus',
          'disabled:bg-surface-tertiary disabled:text-content-tertiary disabled:cursor-not-allowed',
          error
            ? 'border-status-error-border focus:ring-status-error-border focus:border-status-error-border'
            : 'border-border-field hover:border-gray-500',
          isOpen && 'ring-2 ring-border-focus border-border-focus'
        )}
      >
        <span id={valueId} className={cn('truncate', !selectedOption && 'text-content-tertiary')}>
          {loading ? 'Loading...' : selectedOption?.label || placeholder}
        </span>
        <ChevronDownIcon
          className={cn('w-4 h-4 ml-2 text-content-muted transition-transform flex-shrink-0', isOpen && 'rotate-180')}
        />
      </button>

      {/* Dropdown menu */}
      {isOpen && (
        <div
          ref={popupRef}
          style={{ maxHeight: placement?.maxHeight }}
          className={cn(
            'absolute z-50 w-full flex flex-col bg-surface-primary border border-border rounded-lg shadow-lg overflow-hidden',
            placement?.side === 'above' ? 'bottom-full mb-1' : 'mt-1',
          )}
        >
          {/* Search input */}
          <div className="p-2 border-b border-gray-100">
            <div className="relative">
              <svg
                className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-content-muted"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
                aria-hidden="true"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
                />
              </svg>
              <input
                ref={inputRef}
                type="text"
                role="combobox"
                aria-expanded={isOpen}
                aria-controls={listboxId}
                aria-autocomplete="list"
                aria-activedescendant={highlighted >= 0 ? optionId(highlighted) : undefined}
                aria-label={searchPlaceholder}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder={searchPlaceholder}
                className="w-full pl-9 pr-3 py-2 text-sm border border-border-field rounded-md focus:outline-none focus:ring-1 focus:ring-border-focus focus:border-border-focus"
              />
            </div>
          </div>

          {/* Options list */}
          <ul
            ref={listRef}
            id={listboxId}
            role="listbox"
            aria-label={label ?? placeholder}
            className="min-h-0 max-h-60 overflow-auto py-1"
          >
            {filteredOptions.length === 0 ? (
              <li role="presentation" className="px-3 py-2 text-sm text-content-tertiary text-center">
                No results found
              </li>
            ) : (
              filteredOptions.map((option, index) => (
                <li
                  key={option.value}
                  id={optionId(index)}
                  role="option"
                  aria-selected={option.value === value}
                  aria-disabled={option.disabled}
                  onClick={() => !option.disabled && handleSelect(option.value)}
                  onMouseEnter={() => setHighlighted(index)}
                  className={cn(
                    'px-3 py-2 text-sm cursor-pointer transition-colors flex items-center gap-2',
                    option.disabled && 'text-content-muted cursor-not-allowed',
                    !option.disabled && highlighted === index && 'bg-accent-light',
                    !option.disabled && option.value === value && 'bg-accent-muted text-blue-900',
                  )}
                >
                  {option.value === value && (
                    <CheckIcon className="w-4 h-4 text-accent flex-shrink-0" />
                  )}
                  <span className={cn(option.value !== value && 'pl-6')}>{option.label}</span>
                </li>
              ))
            )}
          </ul>
        </div>
      )}
    </div>
  )
}

SearchableSelect.displayName = 'SearchableSelect'
