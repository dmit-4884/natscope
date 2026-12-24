import { useMemo } from 'react'
import type { ConnectionLabel } from '@/api/connections'
import { useActiveConnection } from './useActiveConnection'

export interface ConnectionPolicy {
  /** Also true until the connection is known, so no page offers a write it may have to take back. */
  readOnly: boolean
  label: ConnectionLabel | null
  known: boolean
}

export function useConnectionPolicy(): ConnectionPolicy {
  const { connection } = useActiveConnection()
  const readOnly = connection?.readOnly ?? true
  const label = connection?.label ?? null
  const known = connection !== null
  return useMemo(() => ({ readOnly, label, known }), [readOnly, label, known])
}
