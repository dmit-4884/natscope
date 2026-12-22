import { ChevronLeftIcon } from '@/components/ui'

/** Leads from the details back to the list on phones, where the two take turns on the screen. */
export function BackToList({ label, onBack }: { label: string; onBack: () => void }) {
  return (
    <button
      type="button"
      onClick={onBack}
      className="flex shrink-0 items-center gap-1 border-b border-border bg-surface-primary px-3 py-2 text-left text-sm font-medium text-accent hover:text-accent-text md:hidden"
    >
      <ChevronLeftIcon className="w-4 h-4" />
      {label}
    </button>
  )
}
