import { useState } from 'react'
import { DateTimeField } from '@/components/ui'
import { parseLocalTime, toLocalInput } from '@/utils/localTime'

interface Props {
  /** RFC 3339. */
  value: string | undefined
  onChange: (value: string | undefined) => void
  readOnly: boolean
  'aria-labelledby': string
}

/** A moment, typed on the clock of this computer. */
export function TimeInput({ value, onChange, ...props }: Props) {
  // Kept as typed: the moment alone does not tell a time the clocks skip from the one the browser takes instead.
  const [text, setText] = useState(() => (value ? toLocalInput(new Date(value)) : ''))
  return (
    <DateTimeField
      {...props}
      value={text}
      onChange={(next) => {
        setText(next)
        const ms = parseLocalTime(next)
        onChange(ms === null ? undefined : new Date(ms).toISOString())
      }}
    />
  )
}
