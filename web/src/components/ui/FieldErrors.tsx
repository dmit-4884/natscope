import { useLayoutEffect, useMemo, useRef, type ReactNode } from 'react'
import { FieldErrorsContext, type ReportFieldError } from './reportFieldError'

interface FieldErrorsProps {
  /** Called with the names of the fields inside that hold text which is not a value. */
  onChange: (names: string[]) => void
  children: ReactNode
}

/** Knows which fields inside it are wrong, so that the form around them does not send the last right value instead. */
export function FieldErrors({ onChange, children }: FieldErrorsProps) {
  const latest = useRef(onChange)
  useLayoutEffect(() => {
    latest.current = onChange
  })
  const report = useMemo<ReportFieldError>(() => {
    const names = new Map<string, string>()
    return (id, name) => {
      if (name === (names.get(id) ?? null)) return
      if (name === null) names.delete(id)
      else names.set(id, name)
      latest.current([...names.values()])
    }
  }, [])
  return <FieldErrorsContext.Provider value={report}>{children}</FieldErrorsContext.Provider>
}
