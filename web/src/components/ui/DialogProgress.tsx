import { useEffect, useState } from 'react'

/** Shorter actions need no words. */
const QUIET_S = 2
/** By then the user may have better things to do than to look at a locked dialog. */
const LEAVE_AFTER_S = 20

/** Says in a locked dialog how long its action runs and that closing would not take it back. */
export function DialogProgress({ onLeave }: { onLeave: () => void }) {
  const [seconds, setSeconds] = useState(0)
  useEffect(() => {
    const started = Date.now()
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 1000)
    return () => clearInterval(timer)
  }, [])

  if (seconds < QUIET_S) return null
  return (
    <div className="px-6 py-3 border-t border-border bg-status-warning-bg text-sm text-amber-900" data-testid="dialog-progress">
      <p role="status">The request is sent and cannot be taken back. Waiting for the answer…</p>
      <p className="text-xs tabular-nums">{seconds} s so far</p>
      {seconds >= LEAVE_AFTER_S && (
        <button type="button" onClick={onLeave} className="mt-1 text-accent hover:text-accent-text underline">
          Close and let it finish; its result shows up as a message
        </button>
      )}
    </div>
  )
}
