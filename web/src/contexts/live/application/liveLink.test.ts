import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { create, toBinary } from '@bufbuild/protobuf'
import { Code, ConnectError } from '@connectrpc/connect'
import { ErrorInfoSchema } from '@/gen/google/rpc/error_details_pb'
import { LiveEventSchema, LiveReload_Cause, type LiveEvent } from '@/gen/services/grpc/nats/v1/live/nats_live_service_pb'
import { LiveFeed } from './LiveFeed'
import { LiveLink } from './liveLink'

interface Call {
  request: { browser?: { id: string; takeOver: boolean } }
  signal: AbortSignal
  send: (event: LiveEvent) => void
  fail: (error: Error) => void
}

const calls = vi.hoisted(() => [] as Call[])
const back = vi.hoisted(() => new Set<() => void>())

vi.mock('@/api/grpc/transport', () => ({
  natscopeLink: { noAnswer: vi.fn(), onBack: (listener: () => void) => (back.add(listener), () => back.delete(listener)) },
}))

vi.mock('@/api/grpc/clients', () => ({
  liveClient: {
    subscribe: (request: Call['request'], { signal }: { signal: AbortSignal }) => {
      const queue: (LiveEvent | Error)[] = []
      let wake = () => {}
      const push = (item: LiveEvent | Error) => {
        queue.push(item)
        wake()
      }
      signal.addEventListener('abort', () => push(new ConnectError('aborted', Code.Canceled)))
      calls.push({ request, signal, send: push, fail: push })
      return (async function* () {
        for (;;) {
          const item = queue.shift()
          if (item instanceof Error) throw item
          if (item) yield item
          else await new Promise<void>((resolve) => (wake = resolve))
        }
      })()
    },
  },
}))

const started = create(LiveEventSchema, { event: { case: 'started', value: {} } })

function refusal(code: Code, reason: string): ConnectError {
  const error = new ConnectError('refused', code)
  error.details = [{ type: ErrorInfoSchema.typeName, value: toBinary(ErrorInfoSchema, create(ErrorInfoSchema, { reason })) }]
  return error
}

const later = (ms: number) => vi.advanceTimersByTimeAsync(ms)

describe('LiveLink', () => {
  let feed: LiveFeed
  let link: LiveLink
  const onReload = vi.fn()

  beforeEach(async () => {
    vi.useFakeTimers()
    calls.length = 0
    back.clear()
    onReload.mockReset()
    feed = new LiveFeed(50)
    link = new LiveLink({ feed, request: () => ({ connectionId: 'c1' }), onReload })
    await later(0)
  })
  afterEach(() => {
    link.close()
    vi.useRealTimers()
  })

  it('is live once the first event came', async () => {
    expect(feed.getState().link).toEqual({ status: 'connecting' })
    calls[0].send(started)
    await later(0)
    expect(feed.getState().link).toEqual({ status: 'live', natsDown: false })
  })

  it('never gives up on a natscope that does not answer', async () => {
    calls[0].send(started)
    await later(0)
    calls[0].fail(new ConnectError('gone', Code.Unavailable))
    for (let minute = 0; minute < 10; minute++) {
      await later(60_000)
      calls.at(-1)!.fail(new ConnectError('gone', Code.Unavailable))
    }
    await later(0)
    expect(feed.getState().link.status).toBe('reconnecting')
    const before = calls.length
    for (let waited = 0; calls.length === before && waited < 15_000; waited += 500) await later(500)
    expect(calls).toHaveLength(before + 1)
    calls.at(-1)!.send(started)
    await later(0)
    expect(feed.getState().link.status).toBe('live')
  })

  it('connects at once when natscope is back, or when the user asks', async () => {
    const drop = async () => {
      calls.at(-1)!.fail(new ConnectError('gone', Code.Unavailable))
      await later(0)
    }
    await drop()
    await later(1500)
    await drop()
    const failed = calls.length
    back.forEach((listener) => listener())
    await later(0)
    expect(calls).toHaveLength(failed + 1)
    await drop()
    link.connect()
    await later(0)
    expect(calls).toHaveLength(failed + 2)
  })

  it('takes silence for a hung natscope', async () => {
    calls[0].send(started)
    await later(9_000)
    calls[0].send(create(LiveEventSchema))
    await later(9_000)
    expect(calls[0].signal.aborted).toBe(false)
    await later(1_100)
    expect(calls[0].signal.aborted).toBe(true)
    expect(feed.getState().link).toEqual({ status: 'reconnecting', error: 'Natscope did not answer in time' })
  })

  it.each([
    ['the stream is gone', refusal(Code.NotFound, 'NATS_STREAM_NOT_FOUND'), 'Refused'],
    ['a right is missing', refusal(Code.PermissionDenied, 'NATS_PERMISSION_VIOLATION'), 'Permission denied'],
  ])('waits for the user when asking again would not help: %s', async (_, error, told) => {
    calls[0].fail(error)
    await later(60_000)
    expect(calls).toHaveLength(1)
    expect(feed.getState().link).toMatchObject({ status: 'stopped', cause: 'failed', error: told })
    link.connect()
    await later(0)
    expect(calls).toHaveLength(2)
    expect(feed.getState().link).toEqual({ status: 'connecting' })
  })

  it('asks for a place now and then while other tabs hold them all, and takes one over on request', async () => {
    const full = refusal(Code.ResourceExhausted, 'LIVE_TOO_MANY')
    calls[0].fail(full)
    await later(0)
    expect(feed.getState().link).toMatchObject({ status: 'stopped', cause: 'too_many' })
    await later(5_000)
    expect(calls).toHaveLength(2)
    expect(calls[1].request.browser).toMatchObject({ takeOver: false, id: calls[0].request.browser!.id })
    calls[1].fail(full)
    await later(0)

    link.connect()
    await later(0)
    expect(calls[2].request.browser!.takeOver).toBe(true)
    calls[2].send(started)
    await later(0)
    calls[2].fail(refusal(Code.Aborted, 'LIVE_TAKEN_OVER'))
    await later(5_000)
    expect(calls[3].request.browser!.takeOver).toBe(false)
    calls[3].fail(full)
    await later(0)
    expect(feed.getState().link).toMatchObject({ status: 'stopped', cause: 'taken_over' })
  })

  it('says what was reloaded and when NATS is down', async () => {
    calls[0].send(started)
    calls[0].send(create(LiveEventSchema, { event: { case: 'reload', value: { cause: LiveReload_Cause.MAPPINGS } } }))
    calls[0].send(create(LiveEventSchema, { event: { case: 'connection', value: { connected: false } } }))
    await later(0)
    expect(onReload).toHaveBeenCalledWith('mappings')
    expect(feed.getState().link).toEqual({ status: 'live', natsDown: true })
  })

  it('makes no call after it is closed', async () => {
    calls[0].fail(new ConnectError('gone', Code.Unavailable))
    await later(0)
    link.close()
    await later(60_000)
    expect(calls).toHaveLength(1)
  })
})
