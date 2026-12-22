import { Button, SubmitButton } from '@/components/ui'

interface Props {
  canSave: boolean
  onSave: () => Promise<void>
  onReset: () => void
}

export function SettingsSaveBar({ canSave, onSave, onReset }: Props) {
  return (
    <div className="shrink-0 flex flex-wrap items-center justify-between gap-3 pt-4 mt-4 border-t border-border short:sticky short:bottom-0 short:z-10 short:bg-surface-secondary short:py-2">
      <Button variant="secondary" onClick={onReset}>
        Reset to defaults
      </Button>
      <SubmitButton onSubmit={onSave} disabled={!canSave}>
        Save changes
      </SubmitButton>
    </div>
  )
}
