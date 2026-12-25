import { NatsUrl } from './NatsUrl'

/** The server an address leads to, the same however the address is written. One that cannot be read stands for itself. */
export function serverOf(address: string): string {
  const url = NatsUrl.create(address)
  if (url.isErr()) return address
  const { host, port, path } = url.value
  const place = path.replace(/#.*/, '').replace(/\/(?=\?|$)/, '')
  return `${url.value.isWebSocket() ? 'websocket' : 'tcp'} ${host.toLowerCase()}:${port}${place}`
}

/**
 * Whether an address is another way to write a known one, or its encrypted form. One that gives up the encryption is not:
 * a secret would travel in the open. The server decides the same way, in internal/entities/server_address.go.
 */
export function leadsTo(address: string, known: string): boolean {
  const isEncrypted = (url: string) => /^(tls|wss):/.test(url.trim())
  return serverOf(address) === serverOf(known) && (isEncrypted(address) || !isEncrypted(known))
}
