import { useEffect, useState } from 'react'
import { Badge } from '@/components/ui'
import { useActiveConnection, useServerCapabilities } from '@/contexts/connection'
import { plural } from '@/utils/plural'
import { ConfigField } from './ConfigField'
import { fieldKeys, lockReason, type FieldIssue, type FieldKey, type FieldSet } from './fields'
import { SectionPanel } from './SectionPanel'

export interface FormSection {
  label: string
  /** The fields stand side by side, or below each other; without it the section is a single field that needs no label. */
  layout?: 'grid' | 'column'
}

interface ConfigFormProps<T extends object, Section extends string> {
  fields: FieldSet<T>
  /** In the order they are shown; a field of any other section is not. */
  sections: Partial<Record<Section, FormSection>>
  value: T
  onChange: (value: T) => void
  /** The resource that is edited; null for a new one. */
  stored: T | null
  /** What is wrong, each at its field. */
  issues: FieldIssue<T>[]
  /** The sections open at first. */
  open: readonly Section[]
  /** The field NATS refused last; its section opens. */
  refused?: string
  /** Whether a field means nothing as the form stands now. */
  isHidden?: (key: FieldKey<T>) => boolean
  /** Why a field cannot be changed as the form stands now. */
  lockedReason?: (key: FieldKey<T>) => string | undefined
}

/** The settings of a stream, consumer or bucket as a form, drawn after their description. */
export function ConfigForm<T extends object, Section extends string>({
  fields,
  sections,
  value,
  onChange,
  stored,
  issues,
  open: openAtFirst,
  refused,
  isHidden,
  lockedReason,
}: ConfigFormProps<T, Section>) {
  const { connectionId } = useActiveConnection()
  const { unsupportedReason } = useServerCapabilities(connectionId)
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set(openAtFirst))
  const shown = issues.filter((issue) => !issue.missing)

  const refusedSection = fieldKeys(fields).includes(refused as FieldKey<T>) ? fields[refused as FieldKey<T>].section : undefined
  useEffect(() => {
    if (refusedSection) setOpen((previous) => new Set([...previous, refusedSection]))
  }, [refusedSection, refused])

  const toggle = (section: string) =>
    setOpen((previous) => {
      const next = new Set(previous)
      if (!next.delete(section)) next.add(section)
      return next
    })

  return (
    <div className="space-y-4">
      {(Object.entries(sections) as [Section, FormSection][]).map(([section, { label, layout }]) => {
        const keys = fieldKeys(fields).filter((key) => fields[key].section === section && !isHidden?.(key))
        if (keys.length === 0) return null
        const wrong = shown.filter((issue) => keys.includes(issue.field)).length
        return (
          <SectionPanel
            key={section}
            label={label}
            isOpen={open.has(section)}
            onToggle={() => toggle(section)}
            badge={wrong > 0 && !open.has(section) ? <Badge variant="error" size="sm">{plural(wrong, 'problem')}</Badge> : undefined}
          >
            {!layout && <p className="text-xs text-content-tertiary mb-3">{fields[keys[0]].help}</p>}
            <div className={layout === 'grid' ? 'grid grid-cols-2 gap-4' : 'space-y-4'}>
              {keys.map((key) => {
                const def = fields[key]
                return (
                  <ConfigField
                    key={key}
                    def={def}
                    value={value[key]}
                    onChange={(next) => onChange({ ...value, [key]: next })}
                    storedValue={stored?.[key]}
                    isNew={!stored}
                    hideLabel={!layout}
                    error={shown.find((issue) => issue.field === key)?.message}
                    unsupportedReason={def.requires && unsupportedReason(def.requires)}
                    lockedReason={lockedReason?.(key) ?? lockReason(def, stored)}
                  />
                )
              })}
            </div>
          </SectionPanel>
        )
      })}
    </div>
  )
}
