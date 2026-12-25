import { CONNECTION_QUERY_PREFIX } from '@/hooks/useConnectionQuery'

export const connectionKeys = {
  all: ['connections'] as const,
  sidebarLayout: (connectionId: string) => ['connections', 'sidebarLayout', connectionId] as const,
  cliContexts: (upload: number, files: string[]) => ['connections', 'cliContexts', upload, files] as const,
  /** Everything read through a connection. */
  data: (connectionId: string | null) => [CONNECTION_QUERY_PREFIX, connectionId] as const,
  serverInfo: (connectionId: string) => [CONNECTION_QUERY_PREFIX, connectionId, 'serverInfo'] as const,
}
