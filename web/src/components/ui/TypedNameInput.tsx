import { useId } from 'react'
import { Input } from './Input'

interface TypedNameInputProps {
  name: string
  value: string
  onChange: (value: string) => void
  autoFocus?: boolean
}

/** Asks for the name of what is about to be lost, so that nobody confirms by habit. */
export function TypedNameInput({ name, value, onChange, autoFocus = false }: TypedNameInputProps) {
  const id = useId()
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium text-gray-700 mb-1">
        Type <span className="font-mono break-all">{name}</span> to confirm
      </label>
      <Input id={id} value={value} onChange={(e) => onChange(e.target.value)} placeholder={name} autoComplete="off" autoFocus={autoFocus} />
    </div>
  )
}
