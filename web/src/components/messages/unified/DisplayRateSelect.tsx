import { Dropdown } from '@/components/ui'
import { formatCount } from '@/utils/formatters'

const RATES = [0, 1, 5, 10, 25, 50]

interface Props {
  value: number
  /** The rate from Preferences, always there to go back to. */
  preferred: number
  onChange: (rate: number) => void
}

/** How many messages a second a live view shows. */
export function DisplayRateSelect({ value, preferred, onChange }: Props) {
  const rates = [...new Set([...RATES, value, preferred])].sort((a, b) => a - b)
  return (
    <Dropdown
      size="sm"
      label="Display rate"
      value={String(value)}
      onChange={(rate) => onChange(Number(rate))}
      options={rates.map((rate) => ({ value: String(rate), label: rate === 0 ? 'No limit' : `${formatCount(rate)} msg/s` }))}
    />
  )
}
