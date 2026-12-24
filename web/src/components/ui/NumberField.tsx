import { INT32_MAX, INT32_MIN, parseWhole, type Parsed, type Int } from '@/utils/numbers'
import { ParsedInput, type ParsedInputProps } from './ParsedInput'

interface Shared extends Omit<ParsedInputProps<unknown>, 'value' | 'onChange' | 'parse' | 'format' | 'min' | 'max'> {
  /** -1 passes too and stands for no limit. */
  unlimited?: boolean
}

interface NumberProps extends Shared {
  value: number
  onChange: (value: number) => void
  /** 32-bit unless given. */
  min?: number
  max?: number
  /** What an empty field means; without it an empty field is an error. */
  fallback?: number
  optional?: false
}

interface OptionalNumberProps extends Omit<NumberProps, 'value' | 'onChange' | 'fallback' | 'optional'> {
  value: number | null
  onChange: (value: number | null) => void
  optional: true
}

interface IntProps extends Shared {
  value: Int
  onChange: (value: Int) => void
  min: Int
  max: Int
  fallback?: Int
  optional?: false
}

interface OptionalIntProps extends Omit<IntProps, 'value' | 'onChange' | 'fallback' | 'optional'> {
  value: Int | null
  onChange: (value: Int | null) => void
  optional: true
}

const format = (value: Int | null) => (value === null ? '' : String(value))

function parseField(text: string, min: Int, max: Int, empty: Int | null | undefined, unlimited: boolean): Parsed<Int | null> {
  if (unlimited && text.trim() !== '') {
    const parsed = parseWhole(text, { min: -1, max })
    if (parsed.error !== undefined || parsed.value === -1 || parsed.value >= min) return parsed
    return { error: `Enter ${min.toLocaleString('en-US')} or more, or -1 for no limit` }
  }
  if (text.trim() !== '') return parseWhole(text, { min, max })
  return empty === undefined ? { error: 'Enter a number' } : { value: empty }
}

/** Whole numbers: 1,000,000 and 1e6 are read as a million, anything else that is not a whole number is an error. */
export function NumberField({ min = INT32_MIN, max = INT32_MAX, ...props }: NumberProps | OptionalNumberProps) {
  // Bounds within 2^53 leave plain numbers only.
  return <Int64Field {...(props as Omit<IntProps, 'min' | 'max'>)} min={min} max={max} />
}

/** The same for 64-bit settings, without losing digits above 2^53. */
export function Int64Field(props: IntProps | OptionalIntProps) {
  const { min, max, optional, unlimited = false, onChange, ...rest } = props
  const { fallback, ...input } = { fallback: undefined, ...rest }
  return (
    <ParsedInput<Int | null>
      {...input}
      inputMode={min >= 0 && !unlimited ? 'numeric' : undefined}
      onChange={onChange as (value: Int | null) => void}
      parse={(text) => parseField(text, min, max, optional ? null : fallback, unlimited)}
      format={format}
    />
  )
}
