import { useCallback, useLayoutEffect, useRef, useState } from 'react'

/** What tells a new gesture from a repeated one: the repeat flag of a key event. */
export interface SubmitEvent {
  repeat?: boolean
}

/**
 * Wraps an action that writes something: one run at a time, and a held key counts once. `pressOncePerDoubleClick` takes care
 * of double clicks.
 */
export function useSubmit(action: () => unknown): { submit: (event?: SubmitEvent) => void; isSubmitting: boolean } {
  const [isSubmitting, setIsSubmitting] = useState(false)
  const running = useRef(false)
  const latest = useRef(action)
  useLayoutEffect(() => {
    latest.current = action
  })

  const submit = useCallback((event?: SubmitEvent) => {
    if (running.current || event?.repeat) return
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
