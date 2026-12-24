import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useConnectionHealth } from '@/contexts/connection'
import { Button, WarningIcon } from '@/components/ui'
import { useDelayedTrue } from '@/hooks/useDelayedTrue'
import { settingsPaths } from '@/utils/paths'

/** A check that fails once and passes on the next call is not worth a banner. */
const SHOW_AFTER_MS = 1_000

/**
 * Says under the header why the pages of the connection do not load. What failed is read again by itself once the
 * connection is back, see hooks/queryClient.
 */
export function ConnectionProblem({ connectionId }: { connectionId: string }) {
  const { status, problem, needsEdit, refetch } = useConnectionHealth(connectionId)
  const [isChecking, setIsChecking] = useState(false)
  const isShown = useDelayedTrue(problem !== undefined, SHOW_AFTER_MS)
  if (!isShown) return null

  const check = async () => {
    setIsChecking(true)
    await refetch()
    setIsChecking(false)
  }

  return (
    <div
      role="status"
      data-testid="connection-problem"
      className="shrink-0 flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-amber-200 bg-status-warning-bg px-4 py-1.5 text-sm text-amber-900"
    >
      <WarningIcon className="w-4 h-4 shrink-0" />
      <p className="min-w-0 flex-1 break-words">{problem}.{!needsEdit && ' The page goes on by itself once this is over.'}</p>
      {(status === 'disconnected' || needsEdit) && (
        <Link to={settingsPaths(connectionId).connection(connectionId)} className="text-accent hover:text-accent-text">
          Edit connection
        </Link>
      )}
      <Button variant="secondary" size="sm" loading={isChecking} onClick={() => void check()}>
        Check now
      </Button>
    </div>
  )
}
