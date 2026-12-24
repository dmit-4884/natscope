import type { ReactNode } from 'react'
import Tooltip from '@/components/common/Tooltip'
import { Badge, CheckIcon, CloseIcon, PauseIcon, WarningIcon, type BadgeProps } from '@/components/ui'
import type { MappingHealth, MappingHealthInfo } from '@/contexts/mappings'

const LOOK: Record<MappingHealth, { label: string; variant: BadgeProps['variant']; icon: ReactNode }> = {
  ok: { label: 'Ready', variant: 'success', icon: <CheckIcon className="w-3 h-3" /> },
  source_missing: { label: 'Source missing', variant: 'error', icon: <CloseIcon className="w-3 h-3" /> },
  source_disabled: { label: 'Source off', variant: 'warning', icon: <PauseIcon className="w-3 h-3" /> },
  selection_missing: { label: 'No schema', variant: 'warning', icon: <WarningIcon className="w-3 h-3" /> },
  descriptor_missing: { label: 'Not compiled', variant: 'error', icon: <CloseIcon className="w-3 h-3" /> },
  type_missing: { label: 'Type missing', variant: 'error', icon: <CloseIcon className="w-3 h-3" /> },
  mapping_missing: { label: 'Deleted', variant: 'error', icon: <CloseIcon className="w-3 h-3" /> },
}

interface Props {
  /** Undefined while the server has not said. */
  info?: MappingHealthInfo
  /** The check failed, so nothing will come. */
  isUnknown: boolean
}

/** Whether payloads decode through a mapping. The tip is the reason of the server, with what to do about it. */
export function MappingHealthBadge({ info, isUnknown }: Props) {
  if (!info) return <Badge size="sm">{isUnknown ? 'Not checked' : 'Checking…'}</Badge>
  const { label, variant, icon } = LOOK[info.health]
  return (
    <Tooltip content={info.detail}>
      <Badge size="sm" variant={variant} className="gap-1 whitespace-nowrap">
        <span aria-hidden="true">{icon}</span>
        {label}
      </Badge>
    </Tooltip>
  )
}
