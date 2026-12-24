import { formatTimestamp } from '@/utils/formatters'
import { FilterChip, FilterChipsGroup } from '@/components/ui'
import type { FilterValues } from '@/types/messages'

interface FilterChipsProps {
  filters: FilterValues
  onRemoveFilter: (key: keyof FilterValues) => void
  onClearAll: () => void
}

// startDate carries a date+time value (see AdvancedFilters), so it needs
// the timestamp-with-time formatter, not the date-only one.
function formatFilterDate(dateStr: string): string {
  try {
    return formatTimestamp(dateStr, 'absolute')
  } catch {
    return dateStr
  }
}

interface ActiveFilter {
  key: keyof FilterValues
  label: string
  value: string
}

function activeFiltersOf(filters: FilterValues): ActiveFilter[] {
  const activeFilters: ActiveFilter[] = []

  if (filters.subject) {
    activeFilters.push({
      key: 'subject',
      label: 'Subject',
      value: filters.subject,
    })
  }

  if (filters.startSequence !== null) {
    activeFilters.push({
      key: 'startSequence',
      label: 'From Seq',
      value: filters.startSequence.toString(),
    })
  }

  if (filters.startDate) {
    activeFilters.push({
      key: 'startDate',
      label: 'From',
      value: formatFilterDate(filters.startDate),
    })
  }

  if (filters.contentFilter) {
    activeFilters.push({
      key: 'contentFilter',
      label: filters.contentRegex ? 'Regex' : 'Content',
      value: filters.contentFilter,
    })
  }

  if (filters.header) {
    activeFilters.push({ key: 'header', label: 'Header', value: filters.header })
  }

  if (filters.stopSequence !== null) {
    activeFilters.push({ key: 'stopSequence', label: 'Stop at Seq', value: filters.stopSequence.toString() })
  }

  if (filters.stopDate) {
    activeFilters.push({ key: 'stopDate', label: 'Stop at', value: formatFilterDate(filters.stopDate) })
  }

  return activeFilters
}

/** The active filters to look at. */
export function FilterChipList({ filters }: { filters: FilterValues }) {
  return (
    <ul className="flex flex-wrap gap-1">
      {activeFiltersOf(filters).map(({ key, label, value }) => (
        <li key={key} className="rounded bg-accent-light px-1.5 py-0.5 text-accent-text break-all">
          {label}: <span className="font-mono">{value}</span>
        </li>
      ))}
    </ul>
  )
}

export default function FilterChips({ filters, onRemoveFilter, onClearAll }: FilterChipsProps) {
  const activeFilters = activeFiltersOf(filters)
  if (activeFilters.length === 0) return null

  return (
    <FilterChipsGroup onClearAll={activeFilters.length > 1 ? onClearAll : undefined}>
      {activeFilters.map((filter) => (
        <FilterChip
          key={filter.key}
          variant="primary"
          label={filter.label}
          value={filter.value}
          onRemove={() => onRemoveFilter(filter.key)}
        />
      ))}
    </FilterChipsGroup>
  )
}
