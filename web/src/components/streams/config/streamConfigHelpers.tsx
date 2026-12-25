import Tooltip from '@/components/common/Tooltip'
import { Badge } from '@/components/ui'
import type { ReplicaInfo } from '@/types/nats'
import { replicaState } from './streamConfigUtils'

/** Small flag badge. */
export function Flag({ label, color, hint }: { label: string; color: 'red' | 'green'; hint?: string }) {
  const colors = {
    red: 'bg-status-error-bg text-red-700',
    green: 'bg-status-success-bg text-green-700',
  }
  const badge = <span className={`px-2 py-1 text-xs rounded ${colors[color]}`}>{label}</span>
  if (hint) {
    return (
      <Tooltip content={hint} position="bottom">
        {badge}
      </Tooltip>
    )
  }
  return badge
}

export function ReplicaBadge({ replica }: { replica: ReplicaInfo }) {
  const state = replicaState(replica)
  return (
    <Tooltip content={state.detail} position="bottom">
      <Badge variant={state.variant} className="gap-1.5" data-testid={`replica-${replica.name}`}>
        <span className="w-1.5 h-1.5 rounded-full bg-current shrink-0" aria-hidden="true" />
        {replica.name}
        {state.label && <span className="font-normal">{state.label}</span>}
      </Badge>
    </Tooltip>
  )
}
