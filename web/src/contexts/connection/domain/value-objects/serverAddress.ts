import { NatsUrl } from './NatsUrl'

/** The server an address leads to, the same however the address is written. One that cannot be read stands for itself. */
export function serverOf(address: string): string {
  const url = NatsUrl.create(address)
  if (url.isErr()) return address
  return `${url.value.isWebSocket() ? 'websocket' : 'tcp'} ${url.value.host.toLowerCase()}:${url.value.port}`
}
