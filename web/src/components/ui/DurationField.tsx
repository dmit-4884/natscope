import { durationText, parseDuration } from '@/utils/duration'
import type { Parsed } from '@/utils/numbers'
import { ParsedInput, type ParsedInputProps } from './ParsedInput'

export interface DurationFieldProps extends Omit<ParsedInputProps<number>, 'parse' | 'format' | 'min' | 'max'> {
  /** Nanoseconds, which the user never sees: the field shows and reads 30s, 5m or 1h30m. */
  value: number
  onChange: (ns: number) => void
  /** Nanoseconds; 0 passes anyway unless `required`. */
  min?: number
  max?: number
  /** What an empty field means, 0 unless given. */
  fallback?: number
  required?: boolean
  /** Refuses parts of a second, which the server would drop. */
  wholeSeconds?: boolean
}

export function DurationField({ min = 0, max = Infinity, fallback = 0, required = false, wholeSeconds = false, ...props }: DurationFieldProps) {
  const parse = (text: string): Parsed<number> => {
    if (text.trim() === '') return required ? { error: 'Enter a duration, like 30s or 5m' } : { value: fallback }
    const parsed = parseDuration(text)
    if (parsed.error !== undefined || (parsed.value === 0 && !required)) return parsed
    if (parsed.value < min) return { error: `Enter ${durationText(min)} or more${required ? '' : ', or 0'}` }
    if (wholeSeconds && parsed.value % 1_000_000_000 !== 0) return { error: 'Enter whole seconds' }
    if (parsed.value > max) return { error: `Enter ${durationText(max)} or less` }
    return parsed
  }
  return <ParsedInput<number> placeholder="30s, 5m, 1h30m" {...props} parse={parse} format={durationText} />
}
