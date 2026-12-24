import { Button, SubmitButton } from '@/components/ui'

interface Props {
  canSave: boolean
  /** What to fix before the settings can be saved. */
  blockedReason?: string
  onSave: () => Promise<void>
  onReset: () => void
}

export function SettingsSaveBar({ canSave, blockedReason, onSave, onReset }: Props) {
  return (
    <div className="shrink-0 flex flex-wrap items-center justify-between gap-3 pt-4 mt-4 border-t border-border short:sticky short:bottom-0 short:z-10 short:bg-surface-secondary short:py-2">
      <Button variant="secondary" onClick={onReset}>
        Reset to defaults
      </Button>
      {blockedReason && <p className="ml-auto text-sm text-content-secondary">{blockedReason}</p>}
      <SubmitButton onSubmit={onSave} disabled={!canSave || !!blockedReason}>
        Save changes
      </SubmitButton>
    </div>
  )
}
