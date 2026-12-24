import { useActiveConnection, useConnectionHealth } from '@/contexts/connection'
import { ConnectionBadges } from './ConnectionBadges'

/** Names the connection an action goes to. Streams and buckets have the same names on dev and on prod. */
export function ConnectionTarget() {
  const { connection } = useActiveConnection()
  const { url } = useConnectionHealth(connection?.id ?? null)
  if (!connection) return null
  return (
    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-content-secondary" data-testid="connection-target">
      Connection
      <strong className="break-all text-content-primary">{connection.name}</strong>
      <ConnectionBadges policy={{ label: connection.label ?? null, readOnly: false }} />
      <span className="font-mono text-xs break-all">{url ?? connection.urls.join(', ')}</span>
    </p>
  )
}
