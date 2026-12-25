import { Button, RefreshIcon, Toggle } from '@/components/ui'

interface AutoRefreshProps {
  enabled: boolean
  onEnabledChange: (enabled: boolean) => void
  /** Whether a refresh the user asked for is on its way. */
  isRefreshing: boolean
  onRefresh: () => void
}

/** The switch of a page that reads itself again every few seconds, and the button that does it now. */
export function AutoRefresh({ enabled, onEnabledChange, isRefreshing, onRefresh }: AutoRefreshProps) {
  return (
    <>
      <label className="flex items-center gap-2 text-xs text-content-secondary">
        <Toggle checked={enabled} onChange={onEnabledChange} size="xs" label="Auto-refresh every 5 seconds" />
        Auto-refresh
      </label>
      <Button
        size="sm"
        variant="secondary"
        icon={<RefreshIcon className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />}
        onClick={() => {
          if (!isRefreshing) onRefresh()
        }}
        aria-disabled={isRefreshing}
        className="aria-disabled:opacity-50 aria-disabled:cursor-not-allowed"
      >
        Refresh
      </Button>
    </>
  )
}
