import type { ServerTestResult } from '@/api/connections'
import { stripErrorCodePrefix } from '@/api/errors'
import { Alert, CheckIcon, CloseIcon } from '@/components/ui'

export const SERVERS_HINT =
  'List nodes of one cluster. Natscope uses whichever answers and goes over to another one when it stops.'

/** Whether the servers that answered are not one cluster, so a failover would show another system. */
function areSeparate(servers: ServerTestResult[]): boolean {
  const systems = servers.filter((s) => s.success).map((s) => s.clusterName || s.serverId)
  return new Set(systems).size > 1
}

/** What each server of a connection answered to the test. One server is told by the test itself. */
export function ServerTests({ servers }: { servers: ServerTestResult[] }) {
  if (servers.length < 2) return null
  return (
    <div className="space-y-2" data-testid="server-tests">
      <ul className="space-y-1 text-xs" aria-label="Servers">
        {servers.map((server) => (
          <li key={server.url} className="flex items-start gap-2">
            <span
              role="img"
              aria-label={server.success ? 'Connected' : 'Failed'}
              className={`mt-0.5 shrink-0 ${server.success ? 'text-status-success-text' : 'text-status-error-text'}`}
            >
              {server.success ? <CheckIcon className="w-3.5 h-3.5" /> : <CloseIcon className="w-3.5 h-3.5" />}
            </span>
            <span className="min-w-0 break-words">
              <span className="font-mono break-all">{server.url}</span>
              <span className="block text-content-tertiary">
                {server.success
                  ? `${server.serverName}${server.clusterName ? `, cluster ${server.clusterName}` : ''}`
                  : stripErrorCodePrefix(server.error)}
              </span>
            </span>
          </li>
        ))}
      </ul>
      {areSeparate(servers) && (
        <Alert variant="warning">
          These servers are not nodes of one cluster, so they hold different streams. Give each its own connection: natscope may
          go over from one to the other.
        </Alert>
      )}
    </div>
  )
}
