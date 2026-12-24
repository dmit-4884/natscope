import { Button, Toggle } from '@/components/ui'
import type { useKVWatch } from '@/contexts/kv'

interface LiveUpdatesProps {
  isOn: boolean
  onChange: (on: boolean) => void
  watch: ReturnType<typeof useKVWatch>
}

export function LiveUpdates({ isOn, onChange, watch }: LiveUpdatesProps) {
  return (
    <>
      <div className="flex items-center gap-2 text-xs">
        <label className="flex shrink-0 items-center gap-2 text-content-secondary">
          <Toggle size="xs" checked={isOn} onChange={onChange} label="Live updates" />
          Live updates
        </label>
        {watch.status === 'starting' && <span className="text-content-tertiary">Starting…</span>}
        {watch.status === 'reconnecting' && (
          <span className="min-w-0 truncate text-status-warning-text" title={watch.error}>
            Reconnecting… ({watch.error})
          </span>
        )}
        {watch.status === 'live' && (
          <span className="flex items-center gap-1 text-status-success-text">
            <span className="w-1.5 h-1.5 rounded-full bg-status-success-text" aria-hidden="true" />
            <span>Live</span>
          </span>
        )}
        {watch.status === 'offline' && (
          <span className="min-w-0 truncate text-status-warning-text">
            The bucket's stream is offline; waiting for its server to return
          </span>
        )}
      </div>
      {watch.status === 'stopped' && (
        <div className="flex items-center gap-2 text-xs text-status-error-text">
          <span className="min-w-0 truncate" title={watch.error}>Stopped: {watch.error}</span>
          <Button size="sm" variant="ghost" onClick={watch.restart}>
            {watch.crowdedOut ? 'Make it live here' : 'Restart'}
          </Button>
        </div>
      )}
    </>
  )
}
