/** The ports nats.go dials for an address without one. */
const DEFAULT_PORTS = { nats: 4222, tls: 4222, ws: 80, wss: 443 }
const MAX_PORT = 65535
const ADDRESS_PATTERN =
  /^(?:(nats|tls|ws|wss):\/\/)?(?:[^\s<>/?#@]*@)?(\[[0-9A-Fa-f:.]+\]|[^\s<>:/?#@[\]]+)(?::(\d{1,5}))?([/?#][^\s<>]*)?$/

export interface ServerAddress {
  /** The address as it was written, trimmed. */
  url: string
  protocol: keyof typeof DEFAULT_PORTS
  host: string
  port: number
  /** What follows the host, such as the path of a WebSocket behind a proxy. */
  path: string
}

/**
 * Reads the address of a NATS server, or says what is wrong with it. The scheme may be left out when there is no path, and
 * an IPv6 host stands in brackets.
 */
export function readServerAddress(text: string): ServerAddress | { error: string } {
  const url = text.trim()
  if (!url) return { error: 'URL cannot be empty' }

  const match = ADDRESS_PATTERN.exec(url)
  if (!match || (match[4] && !match[1])) return { error: 'Enter a server as nats://host:port, host:port or nats://[::1]:4222' }

  const [, scheme = 'nats', host, portText, path = ''] = match
  // A "/", "?" or "#" in a password cuts it in two: the user name is taken for the host then.
  if (path.includes('@')) return { error: 'Write , / ? # and @ in a password as %2C %2F %3F %23 and %40, and @ in a path as %40' }

  const protocol = scheme as ServerAddress['protocol']
  const port = portText ? parseInt(portText, 10) : DEFAULT_PORTS[protocol]
  if (port < 1 || port > MAX_PORT) return { error: `A port is a number from 1 to ${MAX_PORT}` }

  return { url, protocol, host, port, path }
}

/** The server an address leads to, the same however the address is written. One that cannot be read stands for itself. */
export function serverOf(address: string): string {
  const read = readServerAddress(address)
  if ('error' in read) return address
  const { protocol, host, port, path } = read
  const place = path.replace(/#.*/, '').replace(/\/(?=\?|$)/, '')
  const transport = protocol === 'ws' || protocol === 'wss' ? 'websocket' : 'tcp'
  return `${transport} ${host.toLowerCase()}:${port}${place}`
}

/**
 * Whether an address is another way to write a known one, or its encrypted form. One that gives up the encryption is not:
 * a secret would travel in the open. The server decides the same way, in internal/entities/server_address.go.
 */
export function leadsTo(address: string, known: string): boolean {
  const isEncrypted = (url: string) => /^(tls|wss):/.test(url.trim())
  return serverOf(address) === serverOf(known) && (isEncrypted(address) || !isEncrypted(known))
}
