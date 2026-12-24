import { useProtoSources } from '@/contexts/proto'
import { Dropdown } from '@/components/ui'

interface Props {
  value: string
  onChange: (sourceId: string) => void
  placeholder?: string
  /** The accessible name; a visible <label> goes with `id` instead. */
  label?: string
  id?: string
}

/** Picks an enabled proto source. The one that is picked already stays in the list when it is off or deleted. */
export function SourcePicker({ value, onChange, placeholder = 'Select source…', label, id }: Props) {
  const { data: sources, isLoading } = useProtoSources()
  const options = (sources ?? [])
    .filter((source) => source.enabled || source.id === value)
    .map((source) => ({ value: source.id, label: source.enabled ? source.name : `${source.name} (off)` }))
  if (sources && value && !sources.some((source) => source.id === value)) options.unshift({ value, label: 'Deleted source' })

  return (
    <Dropdown
      id={id}
      label={label}
      options={options}
      value={value}
      onChange={onChange}
      placeholder={sources && options.length === 0 ? 'No enabled proto sources' : placeholder}
      disabled={options.length === 0}
      loading={isLoading}
    />
  )
}
