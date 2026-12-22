import { useCallback, useEffect, useRef, type KeyboardEvent } from 'react'

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'area[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',')

function getFocusable(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => !el.hasAttribute('disabled') && el.tabIndex !== -1,
  )
}

const FORM_FIELD_SELECTOR = 'input, select, textarea'

/** Focuses the first candidate that takes focus; a hidden or detached one does not. */
function focusFirst(dialog: HTMLElement, candidates: (HTMLElement | null | undefined)[]) {
  for (const candidate of candidates) {
    candidate?.focus()
    if (dialog.contains(document.activeElement)) return
  }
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

  const onKeyDown = useCallback((e: KeyboardEvent<T>) => {
    if (e.key !== 'Tab') return

    const node = dialogRef.current
    if (!node) return

    const focusables = getFocusable(node)
    if (focusables.length === 0) {
      e.preventDefault()
      node.focus()
      return
    }

    const first = focusables[0]
    const last = focusables[focusables.length - 1]
    const active = document.activeElement as HTMLElement | null

    if (e.shiftKey) {
      if (active === first || !node.contains(active)) {
        e.preventDefault()
        last.focus()
      }
    } else if (active === last) {
      e.preventDefault()
      first.focus()
    }
  }, [])

  return { dialogRef, onKeyDown }
}
