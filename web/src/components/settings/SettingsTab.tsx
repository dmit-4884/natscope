import { useState, useCallback, useMemo } from 'react'
import { toast } from '@/utils/toast'
import { describeFailure } from '@/api/errors'
import {
  useSettings,
  useUpdateSettings,
  useResetSettings,
  type UserSettings,
  type UserSettingsUpdate,
} from '@/contexts/settings'
import { DestructiveConfirm, FieldErrors, fixFieldsFirst, QueryErrorState, Spinner } from '@/components/ui'
import { useUnsavedChanges } from '@/components/common/unsavedChanges'
import { changedFields } from '@/utils/changedFields'
import { HelpModal } from './HelpModal'
import { MessageFetchPolicySection } from './sections/MessageFetchPolicySection'
import { LiveSubscriptionSection } from './sections/LiveSubscriptionSection'
import { DisplayPreferencesSection } from './sections/DisplayPreferencesSection'
import { PublishPolicySection } from './sections/PublishPolicySection'
import { BehaviorSettingsSection } from './sections/BehaviorSettingsSection'
import { SettingsSaveBar } from './SettingsSaveBar'
import type { HelpKey } from './helpContent'

const SECTIONS = ['messages', 'live', 'display', 'publish', 'behavior'] as const

type SectionId = (typeof SECTIONS)[number]

/** The edits that differ from the saved settings; a value put back is no change. */
function changedSettings(settings: UserSettings, edits: UserSettingsUpdate): UserSettingsUpdate {
  const changed = SECTIONS.map((section) => [section, changedFields<object>(settings[section].toObject(), edits[section] ?? {})] as const)
  return Object.fromEntries(changed.filter(([, fields]) => Object.keys(fields).length > 0))
}

export default function SettingsTab() {
  const { data: settings, isLoading, error, refetch } = useSettings()
  const updateSettings = useUpdateSettings({ silent: true })
  const resetSettings = useResetSettings({ silent: true })

  /** The fields the user changed here. Only they are saved, so a change made in another tab stays. */
  const [edits, setEdits] = useState<UserSettingsUpdate>({})
  const edit = useCallback(
    <S extends SectionId>(section: S) =>
      (patch: UserSettingsUpdate[S]) =>
        setEdits((previous) => ({ ...previous, [section]: { ...previous[section], ...patch } })),
    [],
  )

  const [openSections, setOpenSections] = useState<Record<SectionId, boolean>>({
    messages: true,
    live: true,
    display: true,
    publish: true,
    behavior: true,
  })

  const [activeHelp, setActiveHelp] = useState<HelpKey | null>(null)
  const [wrongFields, setWrongFields] = useState<string[]>([])
  /** Counts the resets: each one starts the fields anew, mistakes included. */
  const [resets, setResets] = useState(0)
  const [confirmReset, setConfirmReset] = useState(false)
  const changes = useMemo(() => (settings ? changedSettings(settings, edits) : {}), [settings, edits])
  const hasChanges = Object.keys(changes).length > 0
  useUnsavedChanges(hasChanges || wrongFields.length > 0)

  const toggleSection = useCallback((section: SectionId) => {
    setOpenSections((prev) => ({ ...prev, [section]: !prev[section] }))
  }, [])

  const handleSave = async () => {
    try {
      await updateSettings.mutateAsync(changes)
      toast.success('Settings saved')
      setEdits({})
    } catch (err) {
      toast.error(describeFailure('save settings', err))
    }
  }

  const handleReset = async () => {
    try {
      await resetSettings.mutateAsync()
      toast.success('Settings reset to defaults')
      setEdits({})
      setResets((count) => count + 1)
    } catch (err) {
      toast.error(describeFailure('reset settings', err))
    } finally {
      setConfirmReset(false)
    }
  }

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-12">
        <Spinner size="lg" className="text-accent" />
        <span className="ml-2 text-sm text-content-tertiary">Loading settings...</span>
      </div>
    )
  }

  if (!settings) {
    return <QueryErrorState error={error} onRetry={() => void refetch()} />
  }

  return (
    <div className="flex flex-col h-full min-h-0 short:h-auto">
      {activeHelp && <HelpModal helpKey={activeHelp} onClose={() => setActiveHelp(null)} />}

      <FieldErrors key={resets} onChange={setWrongFields}>
        <div className="flex-1 space-y-6 overflow-y-auto short:overflow-visible">
          <MessageFetchPolicySection
            value={{ ...settings.messages.toObject(), ...edits.messages }}
            onChange={edit('messages')}
            isOpen={openSections.messages}
            onToggle={() => toggleSection('messages')}
            onHelp={setActiveHelp}
          />
          <LiveSubscriptionSection
            value={{ ...settings.live.toObject(), ...edits.live }}
            onChange={edit('live')}
            isOpen={openSections.live}
            onToggle={() => toggleSection('live')}
            onHelp={setActiveHelp}
          />
          <DisplayPreferencesSection
            value={{ ...settings.display.toObject(), ...edits.display }}
            onChange={edit('display')}
            isOpen={openSections.display}
            onToggle={() => toggleSection('display')}
            onHelp={setActiveHelp}
          />
          <PublishPolicySection
            value={{ ...settings.publish.toObject(), ...edits.publish }}
            onChange={edit('publish')}
            isOpen={openSections.publish}
            onToggle={() => toggleSection('publish')}
            onHelp={setActiveHelp}
          />
          <BehaviorSettingsSection
            value={{ ...settings.behavior.toObject(), ...edits.behavior }}
            onChange={edit('behavior')}
            isOpen={openSections.behavior}
            onToggle={() => toggleSection('behavior')}
          />
        </div>
      </FieldErrors>

      <SettingsSaveBar canSave={hasChanges} blockedReason={fixFieldsFirst(wrongFields)} onSave={handleSave} onReset={() => setConfirmReset(true)} />

      <DestructiveConfirm
        isOpen={confirmReset}
        title="Reset to defaults"
        description="This sets every preference on this page back to its default, the turned-off confirmations included."
        tone="warning"
        confirmLabel="Reset"
        onCancel={() => setConfirmReset(false)}
        onConfirm={handleReset}
      />
    </div>
  )
}
