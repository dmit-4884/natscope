import { useCallback, useEffect, useRef, type KeyboardEvent } from 'react'

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'area[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
  '[contenteditable="true"]',
].join(',')

/** Of the radio buttons of a group the Tab key stops at one only: the chosen one, or the first. */
function isRadioStop(el: HTMLElement, container: HTMLElement): boolean {
  if (!(el instanceof HTMLInputElement) || el.type !== 'radio' || !el.name) return true
  const group = Array.from(container.querySelectorAll<HTMLInputElement>('input[type="radio"]')).filter((radio) => radio.name === el.name)
  return el === (group.find((radio) => radio.checked) ?? group[0])
}

function getFocusable(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => !el.hasAttribute('disabled') && (el.tabIndex !== -1 || el.isContentEditable) && isRadioStop(el, container),
  )
}

const FORM_FIELD_SELECTOR = 'input, select, textarea'

/** Focuses the first candidate that takes focus; a hidden or detached one does not. */
function focusFirst(dialog: HTMLElement, candidates: (HTMLElement | null | undefined)[], from: Element | null = null) {
  for (const candidate of candidates) {
    if (!candidate || candidate === from) continue
    candidate.focus()
    if (document.activeElement !== from && dialog.contains(document.activeElement)) return
  }
}

/** The stop after an element that is none itself, such as the dialog or a text the user clicked. */
function nextStop(stops: HTMLElement[], from: Element | null): number {
  const next = stops.findIndex((stop) => from !== null && from.compareDocumentPosition(stop) & Node.DOCUMENT_POSITION_FOLLOWING)
  return Math.max(next, 0)
}

export function useDialogA11y<T extends HTMLElement>(isOpen: boolean, onClose: () => void) {
  const dialogRef = useRef<T | null>(null)
  const previouslyFocused = useRef<HTMLElement | null>(null)
  const autoFocused = useRef<HTMLElement | null>(null)
  const wasOpen = useRef(false)
  // Read while rendering: an autoFocus field takes the focus before any effect runs.
  if (isOpen && !wasOpen.current) previouslyFocused.current = document.activeElement as HTMLElement | null
  wasOpen.current = isOpen

  useEffect(() => {
    if (!isOpen) return

    const handleKeyDown = (e: globalThis.KeyboardEvent) => {
      // A list or editor inside the dialog that used this Escape itself has called preventDefault.
      if (e.key === 'Escape' && !e.defaultPrevented) {
        onClose()
      }
    }

    document.addEventListener('keydown', handleKeyDown)
    document.body.style.overflow = 'hidden'

    return () => {
      document.removeEventListener('keydown', handleKeyDown)
      document.body.style.overflow = ''
    }
  }, [isOpen, onClose])

  useEffect(() => {
    if (!isOpen) return

    const node = dialogRef.current
    if (!node) {
      return () => previouslyFocused.current?.focus?.()
    }

    if (node.contains(document.activeElement)) autoFocused.current = document.activeElement as HTMLElement
    const raf = requestAnimationFrame(() => {
      if (node.contains(document.activeElement)) return
      const focusables = getFocusable(node)
      focusFirst(node, [
        autoFocused.current,
        node.querySelector<HTMLElement>('[autofocus], [data-autofocus]'),
        focusables.find((el) => el.matches(FORM_FIELD_SELECTOR)),
        focusables[0],
        node,
      ])
    })

    return () => {
      cancelAnimationFrame(raf)
      previouslyFocused.current?.focus?.()
    }
  }, [isOpen])

  // Every stop is set here and not left to the browser: Safari passes over buttons, and would leave the dialog for the page
  // under it.
  const onKeyDown = useCallback((e: KeyboardEvent<T>) => {
    if (e.key !== 'Tab' || e.defaultPrevented) return
    const node = dialogRef.current
    if (!node) return
    const active = document.activeElement as HTMLElement | null
    // A popup of the dialog that lives outside it, such as an open list, sees to its own keys.
    if (active && active !== document.body && !node.contains(active)) return

    e.preventDefault()
    const stops = getFocusable(node)
    const step = e.shiftKey ? -1 : 1
    const at = active ? stops.indexOf(active) : -1
    const first = at === -1 ? (e.shiftKey ? stops.length - 1 : nextStop(stops, active)) : at + step
    const inOrder = stops.map((_, i) => stops[(((first + i * step) % stops.length) + stops.length) % stops.length])
    focusFirst(node, [...inOrder, node], active)
  }, [])

  return { dialogRef, onKeyDown }
}
