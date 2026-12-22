import { useCallback, useLayoutEffect, useRef, useState } from 'react'

/** What tells a new gesture from a repeated one: the click count of a mouse event, the repeat flag of a key event. */
export interface SubmitEvent {
  detail?: number
  repeat?: boolean
}

/**
 * Wraps an action that writes something: one run at a time, and one run per gesture. The second click of a double click
 * and the repeats of a held key are the same gesture, whatever the time the first run took.
 */
export function useSubmit(action: () => unknown): { submit: (event?: SubmitEvent) => void; isSubmitting: boolean } {
  const [isSubmitting, setIsSubmitting] = useState(false)
  const running = useRef(false)
  const latest = useRef(action)
  useLayoutEffect(() => {
    latest.current = action
  })

  const submit = useCallback((event?: SubmitEvent) => {
    if (running.current || event?.repeat || (event?.detail ?? 0) > 1) return
    const result = latest.current()
    if (!(result instanceof Promise)) return
    running.current = true
    setIsSubmitting(true)
    void result.finally(() => {
      running.current = false
      setIsSubmitting(false)
    })
  }, [])

  return { submit, isSubmitting }
}
