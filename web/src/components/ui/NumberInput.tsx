import { forwardRef, useState } from 'react'
import { Input, type InputProps } from './Input'

export interface NumberInputProps extends Omit<InputProps, 'type' | 'value' | 'onChange' | 'onBlur'> {
  value: number
  onChange: (value: number) => void
  /** Reported while the field is empty; without it an empty field leaves the value as it was. */
  fallback?: number
}

/**
 * Whole-number input. The typed text stays on screen while the field has focus, so it can be cleared and retyped;
 * leaving the field shows the value it ended up with.
 */
export const NumberInput = forwardRef<HTMLInputElement, NumberInputProps>(({ value, onChange, fallback, ...props }, ref) => {
  const [text, setText] = useState<string | null>(null)
  return (
    <Input
      ref={ref}
      {...props}
      type="number"
      value={text ?? String(value)}
      onChange={(e) => {
        setText(e.target.value)
        const parsed = parseInt(e.target.value, 10)
        const next = Number.isNaN(parsed) ? fallback : parsed
        if (next !== undefined) onChange(next)
      }}
      onBlur={() => setText(null)}
    />
  )
})
NumberInput.displayName = 'NumberInput'
