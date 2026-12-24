import type { ReactNode } from 'react'
import { Button, Toggle } from '@/components/ui'
import type { WatchState } from './watchState'

interface Props {
  watcherEnabled: boolean
  watch: WatchState
  watchProblem?: string
  onCompile: () => void
  onToggleWatcher: (enabled: boolean) => void
  isCompiling: boolean
  isWatcherPending: boolean
  detectedRoots?: string[]
  rootsOrigin?: string
  /** How the build goes. */
  children: ReactNode
}

export function ProtoSourceLocalFooter({
  watcherEnabled,
  watch,
  watchProblem,
  onCompile,
  onToggleWatcher,
  isCompiling,
  isWatcherPending,
  detectedRoots,
  rootsOrigin,
  children,
}: Props) {
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-xs text-content-tertiary">File Watcher:</span>
          <Toggle
            checked={watcherEnabled}
            onChange={onToggleWatcher}
            disabled={isWatcherPending}
            size="xs"
            label="File watcher"
          />
          {watch === 'on' ? (
            <span className="flex items-center gap-1 text-xs text-status-success-text">
              <span aria-hidden="true" className="relative flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-green-400 opacity-75" />
                <span className="relative inline-flex rounded-full h-2 w-2 bg-green-500" />
              </span>
              Watching
            </span>
          ) : (
            <span className="text-xs text-content-muted">{watch === 'failed' ? 'Not watching' : 'Paused'}</span>
          )}
        </div>
        <Button size="sm" variant="secondary" onClick={onCompile} loading={isCompiling}>
          Compile now
        </Button>
      </div>
      {watch === 'failed' && (
        <p className="text-xs text-status-warning-text p-2 bg-status-warning-bg rounded" data-testid="watch-problem">
          Changes of the files go unnoticed: {watchProblem}
        </p>
      )}
      {children}
      {detectedRoots && detectedRoots.length > 0 && (
        <div className="text-xs text-content-tertiary">
          Roots ({rootsOrigin || 'inferred'}): <span className="font-mono">{detectedRoots.join(', ')}</span>
        </div>
      )}
    </div>
  )
}
