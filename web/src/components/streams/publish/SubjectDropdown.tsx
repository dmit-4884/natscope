import { useState, useEffect, useId, useLayoutEffect, useMemo, useRef, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDownIcon, scrollWithin, useListKeys } from '@/components/ui'

interface Props {
  value: string
  /** Undefined while the subjects of the stream are not known. */
  options: string[] | undefined
  placeholder: string
  onChange: (val: string) => void
}

/**
 * Portal-based subject-pattern dropdown that renders options above the stacking
 * context. The arrows go through the list while the focus stays on the field; Tab leads on to the custom subject.
 */
export function SubjectDropdown({ value, options, placeholder, onChange }: Props) {
  const [open, setOpen] = useState(false)
  const [custom, setCustom] = useState('')
  const btnRef = useRef<HTMLButtonElement>(null)
  const popupRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const customRef = useRef<HTMLInputElement>(null)
  const [pos, setPos] = useState({ top: 0, left: 0, width: 0 })
  const uid = useId()
  const listboxId = `${uid}-subjects`
  const optionId = (index: number) => `${uid}-subject-${index}`

  // The first item clears a subject that is set.
  const items = useMemo(
    () => [...(value ? [{ label: placeholder, subject: '' }] : []), ...(options ?? []).map((subject) => ({ label: subject, subject }))],
    [value, options, placeholder],
  )
  const { highlighted, setHighlighted, move, first } = useListKeys(items)

  const show = () => {
    const selected = items.findIndex((item) => item.subject === value && value !== '')
    setHighlighted(selected >= 0 ? selected : first())
    setOpen(true)
  }

  const close = () => {
    setOpen(false)
    btnRef.current?.focus()
  }

  const pick = (subject: string) => {
    onChange(subject)
    close()
  }

  const commitCustom = () => {
    const subject = custom.trim()
    if (!subject) return
    setCustom('')
    pick(subject)
  }

  const onFieldKeyDown = (event: KeyboardEvent) => {
    if (!open) {
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
      event.preventDefault()
      show()
      return
    }
    if (event.key === 'Tab' && !event.shiftKey) {
      event.preventDefault()
      customRef.current?.focus()
    } else if (event.key === 'Enter' || (event.key === ' ' && highlighted >= 0)) {
      event.preventDefault()
      if (items[highlighted]) pick(items[highlighted].subject)
    } else if (event.key === 'Escape') {
      event.preventDefault()
      close()
    } else if (move(event) !== null) {
      event.preventDefault()
    }
  }

  useLayoutEffect(() => {
    if (open && btnRef.current) {
      const rect = btnRef.current.getBoundingClientRect()
      setPos({ top: rect.bottom + 4, left: rect.left, width: rect.width })
    }
  }, [open])

  useEffect(() => {
    const item = open && listRef.current?.children[highlighted]
    if (item && listRef.current) scrollWithin(listRef.current, item as HTMLElement)
  }, [open, highlighted])

  useEffect(() => {
    if (!open) return
    const handler = (e: MouseEvent) => {
      const target = e.target as Node
      if (btnRef.current?.contains(target) || popupRef.current?.contains(target)) return
      setOpen(false)
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [open])

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        role="combobox"
        onClick={() => (open ? close() : show())}
        onKeyDown={onFieldKeyDown}
        aria-label="Subject Pattern"
        aria-describedby={`${uid}-value`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-activedescendant={open && highlighted >= 0 ? optionId(highlighted) : undefined}
        className="relative w-full px-3 py-2 pr-8 border border-border-strong rounded-lg bg-surface-primary text-sm text-left focus:ring-2 focus:ring-border-focus focus:border-border-focus focus:outline-none"
      >
        <span id={`${uid}-value`} className={value ? 'text-content-primary' : 'text-content-muted'}>{value || placeholder}</span>
        <ChevronDownIcon className="absolute right-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-content-muted pointer-events-none" />
      </button>
      {open &&
        createPortal(
          <div
            ref={popupRef}
            className="fixed bg-surface-primary border border-border rounded-lg shadow-lg"
            style={{ top: pos.top, left: pos.left, width: pos.width, zIndex: 9999 }}
          >
            <div ref={listRef} role="listbox" id={listboxId} aria-label={placeholder} className="max-h-60 overflow-auto">
              {items.map((item, index) => (
                <div
                  key={item.subject}
                  id={optionId(index)}
                  role="option"
                  aria-selected={item.subject !== '' && item.subject === value}
                  // The focus stays on the field.
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseEnter={() => setHighlighted(index)}
                  onClick={() => pick(item.subject)}
                  className={`w-full px-3 py-2 text-sm text-left cursor-pointer transition-colors ${
                    index === highlighted ? 'bg-surface-hover' : ''
                  } ${
                    item.subject === ''
                      ? 'text-content-muted'
                      : item.subject === value
                        ? 'text-accent-text font-medium'
                        : 'text-content-primary'
                  }`}
                >
                  {item.label}
                </div>
              ))}
              {(options ?? []).length === 0 && (
                <div role="presentation" className="px-3 py-2 text-sm text-content-muted">
                  {options ? 'No subjects available' : 'The subjects of the stream are not loaded yet'}
                </div>
              )}
            </div>
            <div className="border-t border-border p-2">
              <input
                ref={customRef}
                type="text"
                value={custom}
                onChange={(e) => setCustom(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    commitCustom()
                  } else if (e.key === 'Escape' || e.key === 'Tab') {
                    e.preventDefault()
                    close()
                  }
                }}
                placeholder="Custom subject… (Enter to use)"
                aria-label="Custom subject"
                className="w-full px-2 py-1.5 text-sm font-mono border border-border-strong rounded focus:ring-1 focus:ring-border-focus focus:border-border-focus focus:outline-none"
              />
            </div>
          </div>,
          document.body,
        )}
    </>
  )
}
