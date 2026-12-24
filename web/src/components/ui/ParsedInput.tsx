import { useRef, useState } from 'react'
import type { Parsed } from '@/utils/numbers'
import { Input, type InputProps } from './Input'
import { useReportFieldError } from './reportFieldError'

export interface ParsedInputProps<T> extends Omit<InputProps, 'type' | 'value' | 'onChange' | 'onBlur' | 'error'> {
  value: T
  onChange: (value: T) => void
  parse: (text: string) => Parsed<T>
  format: (value: T) => string
}

/**
 * A text field that stands for a value. The text stays as typed: while it is wrong, the field says so and the value is the
 * one from before the typing, because 1.000.000 begins with a correct 1. Once the text is right, leaving the field shows
 * how it was read.
 */
export function ParsedInput<T>({ value, onChange, parse, format, errorMessage, disabled, readOnly, ...props }: ParsedInputProps<T>) {
  const input = useRef<HTMLInputElement>(null)
  const [text, setText] = useState(() => format(value))
  const [shown, setShown] = useState(value)
  /** The value of the last text the user was done with. */
  const [settled, setSettled] = useState(value)
  // A value set from outside replaces the text.
  if (value !== shown) {
    setShown(value)
    setSettled(value)
    setText(format(value))
  }

  const error = disabled || readOnly || text === format(value) ? undefined : parse(text).error
  useReportFieldError(input, error !== undefined)

  return (
    <Input
      {...props}
      ref={input}
      autoComplete="off"
      disabled={disabled}
      readOnly={readOnly}
      value={text}
      errorMessage={error ?? errorMessage}
      onChange={(e) => {
        const parsed = parse(e.target.value)
        setText(e.target.value)
        const next = parsed.error === undefined ? parsed.value : settled
        if (parsed.error !== undefined && next === shown) return
        setShown(next)
        onChange(next)
      }}
      onBlur={() => {
        if (parse(text).error !== undefined) return
        setSettled(value)
        setText(format(value))
      }}
    />
  )
}
