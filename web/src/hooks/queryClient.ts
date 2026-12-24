import { MutationCache, QueryCache, QueryClient, type Query, type QueryKey } from '@tanstack/react-query'
import { describeFailure, getErrorMessage, isLinkError, isOutcomeUnknown } from '@/api/errors'
import { natscopeLink } from '@/api/grpc/transport'
import { shouldToastMutationError } from '@/utils/mutationErrorPolicy'
import { toast } from '@/utils/toast'
import { CONNECTION_QUERY_PREFIX } from './useConnectionQuery'

const FIRST_PAUSE_MS = 2_000
const LONGEST_PAUSE_MS = 60_000

/** The part of the key that names the health check of a connection, see useConnectionHealth. */
export const HEALTH_KEY = 'health'

const isHealthCheck = (key: QueryKey) => key[0] === CONNECTION_QUERY_PREFIX && key[2] === HEALTH_KEY

/**
 * Reads again what failed because nobody answered, as soon as somebody does. A query that keeps failing while the link is
 * fine, such as one too heavy for the server, is tried less and less often.
 */
class FailedQueries {
  private readonly rereads = new WeakMap<Query, { count: number; at: number }>()
  private readonly wake = { at: Infinity, timer: 0 }

  /** `isReachable` tells whether the server of a query answers, as far as anybody knows. */
  constructor(
    private readonly client: QueryClient,
    private readonly isReachable: (query: Query) => boolean,
  ) {}

  /** `isBack`: the link was down until now, so the pauses are over. */
  reread(isBack: boolean, belongs: (query: Query) => boolean = () => true): void {
    const now = Date.now()
    const due = new Set<Query>()
    for (const query of this.client.getQueryCache().getAll()) {
      const { status, fetchStatus, error, dataUpdatedAt } = query.state
      if (isHealthCheck(query.queryKey) || !belongs(query)) continue
      if (status !== 'error' || fetchStatus !== 'idle' || !isLinkError(error)) continue
      const last = this.rereads.get(query)
      // Nothing between them succeeded, so the earlier rereads did not help.
      const count = !isBack && last && last.at > dataUpdatedAt ? last.count : 0
      const next = count === 0 ? now : last!.at + Math.min(LONGEST_PAUSE_MS, FIRST_PAUSE_MS * 2 ** count)
      if (next > now) {
        this.wakeAt(next)
        continue
      }
      this.rereads.set(query, { count: count + 1, at: now })
      due.add(query)
    }
    void this.client.invalidateQueries({ predicate: (query) => due.has(query) })
  }

  /** The link may be fine by the time a pause ends, and then nothing else brings the query up again. */
  private wakeAt(at: number): void {
    if (at >= this.wake.at) return
    window.clearTimeout(this.wake.timer)
    this.wake.at = at
    this.wake.timer = window.setTimeout(() => {
      this.wake.at = Infinity
      this.reread(false, this.isReachable)
    }, at - Date.now())
  }
}

export function createQueryClient(): QueryClient {
  /** The connections whose last health check did not find NATS answering. */
  const down = new Set<unknown>()

  const client: QueryClient = new QueryClient({
    queryCache: new QueryCache({
      onSuccess: (data, query) => {
        if (!isHealthCheck(query.queryKey)) return
        const connectionId = query.queryKey[1]
        if ((data as { status: string }).status !== 'connected') {
          down.add(connectionId)
          return
        }
        failed.reread(down.delete(connectionId), ({ queryKey }) => queryKey[0] === CONNECTION_QUERY_PREFIX && queryKey[1] === connectionId)
      },
      onError: (_error, query) => {
        if (isHealthCheck(query.queryKey)) down.add(query.queryKey[1])
      },
    }),
    mutationCache: new MutationCache({
      onError: (error, _variables, _context, mutation) => {
        // Whatever was asked for may be done by now: show what is there instead of what was there before.
        if (isOutcomeUnknown(error)) void client.invalidateQueries()
        if (!shouldToastMutationError(mutation)) return
        const action = mutation.meta?.action
        toast.error(action ? describeFailure(action, error) : getErrorMessage(error))
      },
    }),
    defaultOptions: {
      // Natscope runs on this machine more often than not, so what the browser thinks of the network says nothing about it.
      // Besides, a paused write would go out once the network is back, long after the user gave up on it.
      mutations: { networkMode: 'always' },
      // Conservative cache: fresh enough for manual refetch, long enough to survive tab/stream switching. Live queries
      // override staleTime: 0.
      queries: {
        networkMode: 'always',
        retry: false,
        refetchOnWindowFocus: false,
        staleTime: 30_000,
        gcTime: 5 * 60_000,
      },
    },
  })

  const failed = new FailedQueries(client, ({ queryKey }) => queryKey[0] !== CONNECTION_QUERY_PREFIX || !down.has(queryKey[1]))
  natscopeLink.onBack(() => failed.reread(false))
  return client
}
