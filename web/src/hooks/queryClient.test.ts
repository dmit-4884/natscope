import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Code, ConnectError } from '@connectrpc/connect'
import { MutationObserver, QueryObserver, type QueryClient } from '@tanstack/react-query'
import { NoAnswerError } from '@/api/grpc/noAnswer'
import { createQueryClient } from './queryClient'

const toasts = vi.hoisted(() => ({ error: vi.fn() }))
vi.mock('@/utils/toast', () => ({ toast: toasts }))
const link = vi.hoisted(() => ({ answersAgain: () => {} }))
vi.mock('@/api/grpc/transport', () => ({ natscopeLink: { onBack: (listener: () => void) => void (link.answersAgain = listener) } }))

const closed = () => new ConnectError('nats connection closed', Code.Unavailable, { 'grpc-status': '14' })

describe('createQueryClient', () => {
  let client: QueryClient
  let health: string
  const answerHealth = async () => {
    if (!health) throw closed()
    return { status: health }
  }
  const checkHealth = () =>
    client.fetchQuery({ queryKey: ['conn', 'dev', 'health'], queryFn: answerHealth, staleTime: 0 }).catch(() => undefined)

  /** Shows a query on a page; its answers come from `read`. */
  const show = (key: unknown[], read: () => unknown) => {
    const queryFn = vi.fn(async () => read())
    const stop = new QueryObserver(client, { queryKey: key, queryFn }).subscribe(() => undefined)
    return { queryFn, stop }
  }

  beforeEach(() => {
    vi.useFakeTimers()
    client = createQueryClient()
    health = ''
  })
  afterEach(() => {
    client.clear()
    vi.useRealTimers()
    vi.clearAllMocks()
  })

  it('reads again what failed once NATS answers, on that connection only', async () => {
    const streams = show(['conn', 'dev', 'streams'], () => {
      throw closed()
    })
    const other = show(['conn', 'prod', 'streams'], () => {
      throw closed()
    })
    const refused = show(['conn', 'dev', 'stream', 'X'], () => {
      throw new ConnectError('stream not found', Code.NotFound, { 'grpc-status': '5' })
    })
    await checkHealth()
    await vi.advanceTimersByTimeAsync(0)
    expect(streams.queryFn).toHaveBeenCalledTimes(1)

    health = 'connected'
    await checkHealth()
    await vi.advanceTimersByTimeAsync(0)

    expect(streams.queryFn).toHaveBeenCalledTimes(2)
    expect(other.queryFn).toHaveBeenCalledTimes(1)
    expect(refused.queryFn).toHaveBeenCalledTimes(1)
  })

  it('leaves NATS that does not answer alone', async () => {
    const streams = show(['conn', 'dev', 'streams'], () => {
      throw closed()
    })
    await vi.advanceTimersByTimeAsync(0)

    health = 'not_responding'
    await checkHealth()
    await vi.advanceTimersByTimeAsync(0)

    expect(streams.queryFn).toHaveBeenCalledTimes(1)
  })

  it('tries a query that fails on a healthy connection less and less often', async () => {
    const heavy = show(['conn', 'dev', 'consumers-overview'], () => {
      throw closed()
    })
    health = 'connected'
    for (let second = 0; second < 60; second += 5) {
      await checkHealth()
      await vi.advanceTimersByTimeAsync(5_000)
    }
    expect(heavy.queryFn.mock.calls.length).toBeGreaterThan(2)
    expect(heavy.queryFn.mock.calls.length).toBeLessThan(8)
  })

  it('reads again by itself after a second lost answer, with nothing else to remind it', async () => {
    let lost = 2
    const connections = show(['connections'], () => {
      if (lost-- > 0) throw closed()
      return []
    })
    await vi.advanceTimersByTimeAsync(0)
    link.answersAgain()
    await vi.advanceTimersByTimeAsync(0)
    expect(connections.queryFn).toHaveBeenCalledTimes(2)
    link.answersAgain()
    await vi.advanceTimersByTimeAsync(0)
    expect(connections.queryFn).toHaveBeenCalledTimes(2)

    await vi.advanceTimersByTimeAsync(5_000)
    expect(connections.queryFn).toHaveBeenCalledTimes(3)
  })

  it('sends at once whatever the browser thinks of the network', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    window.dispatchEvent(new Event('offline'))
    const write = vi.fn().mockResolvedValue('done')

    await new MutationObserver(client, { mutationFn: write }).mutate(undefined)
    expect(write).toHaveBeenCalledTimes(1)

    const { queryFn } = show(['templates'], () => [])
    expect(queryFn).toHaveBeenCalledTimes(1)
    window.dispatchEvent(new Event('online'))
  })

  it('reads everything again after a write whose answer was lost, and says that its outcome is unknown', async () => {
    const templates = show(['templates'], () => [])
    await vi.advanceTimersByTimeAsync(0)
    const lost = new ConnectError('lost', Code.Unavailable, undefined, undefined, new NoAnswerError('cut'))

    const remove = { mutationFn: () => Promise.reject(lost), meta: { action: 'delete the template' } }
    await new MutationObserver(client, remove).mutate().catch(() => undefined)
    await vi.advanceTimersByTimeAsync(0)

    expect(templates.queryFn).toHaveBeenCalledTimes(2)
    expect(toasts.error).toHaveBeenCalledWith(
      expect.stringMatching(/^Natscope did not answer, so it is unknown whether the request to delete the template went through/),
    )
  })
})
