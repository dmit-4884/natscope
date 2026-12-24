import { useEffect, useState } from 'react'
import { STREAM_FIELDS, STREAM_SECTIONS } from '@/components/streams/config/streamFields'
import { isMirrorConfigured } from '@/components/streams/config/streamConfigUtils'
import type { StreamIssue } from '@/components/streams/config/streamRules'
import { Badge } from '@/components/ui'
import { useActiveConnection, useServerCapabilities } from '@/contexts/connection'
import type { StreamConfig } from '@/types/nats'
import { plural } from '@/utils/plural'
import { ConfigField } from './ConfigField'
import { fieldKeys, lockReason } from './fields'
import { SectionPanel } from './SectionPanel'

type SectionKey = keyof typeof STREAM_SECTIONS

interface Props {
  value: StreamConfig
  onChange: (value: StreamConfig) => void
  /** The stream that is edited; null for a new one. */
  stored: StreamConfig | null
  /** What is wrong, each at its field. */
  issues: StreamIssue[]
  /** The field NATS refused last; its section opens. */
  refused?: string
}

const SECTION_KEYS = Object.keys(STREAM_SECTIONS) as SectionKey[]
const FLAT_SECTIONS: readonly SectionKey[] = ['basic', 'limits', 'retention', 'advanced']
const MIRROR_SUBJECTS_REASON = 'A mirror copies the messages of its origin and takes no subjects; these are not sent.'

export function StreamFormFields({ value, onChange, stored, issues, refused }: Props) {
  const { connectionId } = useActiveConnection()
  const { unsupportedReason } = useServerCapabilities(connectionId)
  const [open, setOpen] = useState<ReadonlySet<SectionKey>>(() => new Set(stored ? ['basic'] : FLAT_SECTIONS))
  const shown = issues.filter((issue) => !issue.missing)

  useEffect(() => {
    const section = fieldKeys(STREAM_FIELDS).find((key) => key === refused)
    if (section) setOpen((previous) => new Set([...previous, STREAM_FIELDS[section].section as SectionKey]))
  }, [refused])

  const toggle = (section: SectionKey) =>
    setOpen((previous) => {
      const next = new Set(previous)
      if (!next.delete(section)) next.add(section)
      return next
    })

  return (
    <div className="space-y-4">
      {SECTION_KEYS.map((section) => {
        const keys = fieldKeys(STREAM_FIELDS).filter((key) => STREAM_FIELDS[key].section === section)
        const isFlat = FLAT_SECTIONS.includes(section)
        const wrong = shown.filter((issue) => keys.includes(issue.field)).length
        return (
          <SectionPanel
            key={section}
            label={STREAM_SECTIONS[section].label}
            isOpen={open.has(section)}
            onToggle={() => toggle(section)}
            badge={wrong > 0 && !open.has(section) ? <Badge variant="error" size="sm">{plural(wrong, 'problem')}</Badge> : undefined}
          >
            {!isFlat && <p className="text-xs text-content-tertiary mb-3">{STREAM_FIELDS[keys[0]].help}</p>}
            <div className={isFlat && section !== 'basic' ? 'grid grid-cols-2 gap-4' : 'space-y-4'}>
              {keys.map((key) => {
                const def = STREAM_FIELDS[key]
                return (
                  <ConfigField
                    key={key}
                    def={def}
                    value={value[key]}
                    onChange={(next) => onChange({ ...value, [key]: next })}
                    storedValue={stored?.[key]}
                    isNew={!stored}
                    hideLabel={!isFlat}
                    error={shown.find((issue) => issue.field === key)?.message}
                    unsupportedReason={def.requires && unsupportedReason(def.requires)}
                    lockedReason={key === 'subjects' && isMirrorConfigured(value) ? MIRROR_SUBJECTS_REASON : lockReason(def, stored)}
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
