import { useCallback, useLayoutEffect, useRef } from 'react'

/**
 * Lets slow work find out whether its input changed meanwhile. Call the returned function before the work, and what that
 * call returns after it: true means the component is mounted and every value is still the same.
 */
export function useStillCurrent(values: readonly unknown[]): () => () => boolean {
  const latest = useRef<readonly unknown[] | null>(null)
  useLayoutEffect(() => {
    latest.current = values
    return () => {
      latest.current = null
    }
  })
  return useCallback(() => {
    const started = latest.current
    return () => !!started && !!latest.current && started.every((value, i) => Object.is(value, latest.current?.[i]))
  }, [])
}
