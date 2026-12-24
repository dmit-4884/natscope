import { useRef } from 'react'
import { parseLocalTime, repeatedTimeNote, skippedTimeError } from '@/utils/localTime'
import { Input, type InputProps } from './Input'
import { useReportFieldError } from './reportFieldError'

export interface DateTimeFieldProps extends Omit<InputProps, 'type' | 'value' | 'onChange'> {
  /** `YYYY-MM-DDTHH:mm` on the clock of this computer. */
  value: string
  onChange: (value: string) => void
}

/** Date and time. It refuses a time the clocks skip and says which one it took of a time that comes twice. */
export function DateTimeField({ value, onChange, ...props }: DateTimeFieldProps) {
  const input = useRef<HTMLInputElement>(null)
  const error = skippedTimeError(value)
  const note = error ? undefined : repeatedTimeNote(parseLocalTime(value))
  useReportFieldError(input, error !== undefined)
  return (
    <>
      <Input {...props} ref={input} type="datetime-local" value={value} errorMessage={error} onChange={(e) => onChange(e.target.value)} />
      {note && <p className="mt-1 text-xs text-status-warning-text">{note}</p>}
    </>
  )
}
