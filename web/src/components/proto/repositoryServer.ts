import type { ProtoSourceType } from '@/api/protoSources'

const DEFAULT_PORTS: Record<string, string> = { 'http:': '80', 'https:': '443', 'ssh:': '22' }

/**
 * The server a repository or BSR module is read from, such as "https://host:443"; null for what is no address. A stored
 * token belongs to its server: natscope drops it when the repository moves to another one.
 */
export function repositoryServer(sourceType: ProtoSourceType, repository: string): string | null {
  let address = repository.trim()
  if (!address.includes('://')) {
    if (sourceType === 'bsr') address = `https://${address}`
    else if (address.includes(':')) address = `ssh://${address.replace(':', '/')}` // git@host:path
  }
  try {
    const { protocol, hostname, port } = new URL(address)
    return hostname ? `${protocol}//${hostname.toLowerCase()}:${port || (DEFAULT_PORTS[protocol] ?? '')}` : null
  } catch {
    return null
  }
}

/** The host of a repository for a sentence about it. */
export function repositoryHost(sourceType: ProtoSourceType, repository: string): string {
  const server = repositoryServer(sourceType, repository)
  return server ? server.replace(/^\w+:\/\//, '').replace(/:(80|443|22)?$/, '') : repository
}
