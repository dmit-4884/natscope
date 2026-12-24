import { useMemo } from 'react'
import { QueryErrorState, SearchableSelect, type SearchableSelectOption } from '@/components/ui'
import { shortTypeName, useMessageTypes, useProtoSources } from '@/contexts/proto'
import { cn } from '@/utils/cn'

interface Props {
  /** Source whose active schema gives the types. */
  sourceId: string
  /** Full name of the message type; one the source does not have stays in the list and says so. */
  value: string
  onChange: (messageType: string) => void
  id: string
}

/** Picks a message type of one source, found by any part of its full name. */
export function ProtoTypePicker({ sourceId, value, onChange, id }: Props) {
  const { messages, isLoading, isLoadingError, error, refetch } = useMessageTypes()
  const { data: sources = [] } = useProtoSources()
  const source = sources.find((s) => s.id === sourceId)

  const types = useMemo(() => {
    const own = messages.filter((m) => m.sourceId === sourceId)
    return own.sort(
      (a, b) =>
        Number(a.dependency) - Number(b.dependency) ||
        a.packageName.localeCompare(b.packageName) ||
        a.fullName.localeCompare(b.fullName),
    )
  }, [messages, sourceId])

  if (!sourceId) return <Hint id={id}>Pick a source first: the types are those of its schema.</Hint>
  if (isLoading) return <Hint id={id} className="reveal-after-delay">Loading types…</Hint>
  if (isLoadingError) return <QueryErrorState error={error} onRetry={() => void refetch()} className="py-4" />

  const options: SearchableSelectOption[] = types.map((m) => ({
    value: m.fullName,
    label: m.packageName ? `${m.packageName} · ${shortTypeName(m.fullName)}` : m.fullName,
    keywords: m.fullName,
  }))
  const isMissing = value !== '' && !types.some((m) => m.fullName === value)
  if (isMissing) options.unshift({ value, label: value })

  let note = ''
  if (!source) note = 'This source was deleted. Pick another one.'
  else if (!source.enabled) note = 'This source is off, so nothing decodes with it. Turn it on in Proto Files to pick another type.'
  else if (types.length === 0) note = 'This source has no message types yet. Compile it in Proto Files, or pick another source.'
  else if (isMissing) note = 'This source does not have the type. Pick another type or source.'

  return (
    <>
      <SearchableSelect
        id={id}
        options={options}
        value={value}
        onChange={onChange}
        placeholder="Select type…"
        searchPlaceholder="Filter types…"
        disabled={options.length === 0}
        error={isMissing}
      />
      {note && <p className="mt-1 text-xs text-status-warning-text">{note}</p>}
    </>
  )
}

function Hint({ id, className, children }: { id: string; className?: string; children: string }) {
  return (
    <output id={id} className={cn('block px-3 py-2 text-xs text-content-tertiary bg-surface-secondary border border-border rounded-md', className)}>
      {children}
    </output>
  )
}
