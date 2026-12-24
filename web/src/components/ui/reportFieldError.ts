import { createContext, useContext, useEffect, useId, type RefObject } from 'react'

/** Takes the name of a wrong field, or null once the field is right. */
export type ReportFieldError = (id: string, name: string | null) => void

export const FieldErrorsContext = createContext<ReportFieldError>(() => {})

/** The name a screen reader gives the field: its own, or that of its label. */
function fieldName(input: HTMLInputElement): string {
  const labelledBy = document.getElementById(input.getAttribute('aria-labelledby') ?? '')
  return input.getAttribute('aria-label') || (labelledBy ?? input.labels?.[0])?.textContent?.trim() || 'the marked field'
}

/** Reports the field to the `FieldErrors` around it for as long as it is wrong. */
export function useReportFieldError(input: RefObject<HTMLInputElement>, isWrong: boolean): void {
  const report = useContext(FieldErrorsContext)
  const id = useId()
  useEffect(() => {
    report(id, isWrong && input.current ? fieldName(input.current) : null)
  }, [report, id, isWrong, input])
  useEffect(() => () => report(id, null), [report, id])
}

/** Why a form cannot be sent while the named fields are wrong. */
export function fixFieldsFirst(names: string[]): string | undefined {
  return names.length > 0 ? `Fix the value of ${names.join(', ')} first.` : undefined
}
