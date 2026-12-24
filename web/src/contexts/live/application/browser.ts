import { create } from '@bufbuild/protobuf'
import { LiveBrowserSchema, type LiveBrowser } from '@/gen/services/grpc/nats/v1/live/nats_live_service_pb'
import { localStore } from '@/utils/safeStorage'

const KEY = 'natscope:browser'

let id: string | null = null

/** The same for every tab. A browser that keeps nothing gives each tab its own. */
function browserId(): string {
  id ??= localStore.get(KEY)
  if (!id) {
    // crypto.randomUUID is missing on a page opened over plain http by the name of the machine.
    id = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('')
    localStore.set(KEY, id)
  }
  return id
}

/** HTTP/2 carries all calls over one connection, so there is nothing to share out. */
function sharesOneConnection(): boolean {
  const [page] = performance.getEntriesByType?.('navigation') ?? []
  return /^h[23]/.test((page as PerformanceNavigationTiming | undefined)?.nextHopProtocol ?? '')
}

/** Names this browser in a live call, so that natscope leaves connections free for the pages of its other tabs. */
export function liveBrowser(takeOver: boolean): LiveBrowser | undefined {
  return sharesOneConnection() ? undefined : create(LiveBrowserSchema, { id: browserId(), takeOver })
}
