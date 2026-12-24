import { useRef } from 'react'
import { getAccessDenial } from '@/api/errors'
import { getConsumersOverview } from '@/api/stats'
import { useConnectionQuery } from '@/hooks/useConnectionQuery'

export const CONSUMERS_REFRESH_MS = 5000

const CONSUMERS_REFRESH_PER_FETCH = 10
/** Every read asks for the streams again that this NATS user may not read, and the server logs each refusal. */
const REFUSED_REFRESH_MS = 60_000

export function useConsumersOverview(connectionId: string | null, { autoRefresh }: { autoRefresh: boolean }) {
  /**
   * How long the last two answers took. The quicker one tells the work of the server: a single slow answer, like a call
   * that timed out, only says that the server was silent for a while.
   */
  const answersMs = useRef<number[]>([])
  const pauseMs = () => {
    const usualMs = answersMs.current.length > 0 ? Math.min(...answersMs.current) : 0
    return Math.max(CONSUMERS_REFRESH_MS, usualMs * CONSUMERS_REFRESH_PER_FETCH)
  }
  return useConnectionQuery({
    key: ['consumers-overview'],
    connectionId,
    fetcher: async (signal) => {
      const started = Date.now()
      const overview = await getConsumersOverview(connectionId!, signal)
      answersMs.current = [Date.now() - started, ...answersMs.current].slice(0, 2)
      return overview
    },
    refetchInterval: autoRefresh
      ? (data, error) => {
          if (getAccessDenial(error)) return false
          return data?.unreadable.some(({ access }) => access) ? Math.max(REFUSED_REFRESH_MS, pauseMs()) : pauseMs()
        }
      : false,
    staleTime: 0,
  })
}
