import { Code, ConnectError } from '@connectrpc/connect'
import type { MessageInitShape } from '@bufbuild/protobuf'
import { LiveReload_Cause, type LiveEvent, type SubscribeRequestSchema } from '@/gen/services/grpc/nats/v1/live/nats_live_service_pb'
import { toAccessCheck } from '@/api/access'
import { getAccessDenial, getErrorMessage, getErrorReason } from '@/api/errors'
import { liveClient } from '@/api/grpc/clients'
import { NoAnswerError } from '@/api/grpc/noAnswer'
import { natscopeLink } from '@/api/grpc/transport'
import type { FeedLink } from '../domain/feed'
import { liveBrowser } from './browser'
import type { LiveFeed } from './LiveFeed'

export type LiveRequest = MessageInitShape<typeof SubscribeRequestSchema>

const RETRY_FIRST_MS = 1_000
const RETRY_MAX_MS = 10_000
/** How often a tab without a place asks for one. */
const PLACE_RETRY_MS = 5_000
/** Natscope sends something every second. */
const SILENCE_MS = 10_000

/** Asking again brings the same answer: a right is missing, the stream is gone, or the request itself is wrong. */
const FINAL_CODES = [Code.InvalidArgument, Code.PermissionDenied, Code.Unauthenticated, Code.NotFound, Code.FailedPrecondition]

const PLACE_CAUSES: Record<string, 'too_many' | 'taken_over'> = { LIVE_TOO_MANY: 'too_many', LIVE_TAKEN_OVER: 'taken_over' }

export type ReloadCause = 'schemas' | 'mappings'

interface Options {
  feed: LiveFeed
  /** The request as of now: a feed that comes back goes on from another place. */
  request: () => LiveRequest
  onReload: (cause: ReloadCause) => void
}

/** Keeps a feed connected until it is closed. A lost connection is made again, however long that takes. */
export class LiveLink {
  private closed = false
  private attempt: AbortController | null = null
  /** Ends the wait before the next attempt. */
  private wake: (() => void) | null = null
  private takeOver = false
  private failures = 0
  private readonly stopListening: () => void

  constructor(private readonly options: Options) {
    this.stopListening = natscopeLink.onBack(() => {
      if (options.feed.getState().link.status === 'reconnecting') this.wake?.()
    })
    void this.run()
  }

  close(): void {
    this.closed = true
    this.stopListening()
    this.attempt?.abort()
    this.wake?.()
  }

  /** Connects now, in place of another tab if need be. */
  connect(): void {
    this.takeOver = true
    this.wake?.()
  }

  private async run(): Promise<void> {
    const { feed } = this.options
    feed.setLink({ status: 'connecting' })
    while (!this.closed) {
      const error = await this.listen()
      if (this.closed) return
      const { link, wait } = this.afterwards(error, this.wasTaken())
      feed.ended('offline')
      feed.setLink(link)
      await this.pause(wait)
      if (link.status === 'stopped' && wait === null && !this.closed) feed.setLink({ status: 'connecting' })
    }
  }

  private wasTaken(): boolean {
    const { link } = this.options.feed.getState()
    return link.status === 'stopped' && link.cause === 'taken_over'
  }

  /** What an ended connection means, and how long to wait before the next one; null waits for the user. */
  private afterwards(error: unknown, wasTaken: boolean): { link: FeedLink; wait: number | null } {
    const message = getErrorMessage(error)
    const place = PLACE_CAUSES[getErrorReason(error) ?? '']
    if (place) return { link: { status: 'stopped', cause: wasTaken ? 'taken_over' : place, error: message }, wait: PLACE_RETRY_MS }
    if (error instanceof ConnectError && FINAL_CODES.includes(error.code)) {
      return { link: { status: 'stopped', cause: 'failed', error: message, access: getAccessDenial(error) ?? undefined }, wait: null }
    }
    const wait = Math.min(RETRY_MAX_MS, RETRY_FIRST_MS * 2 ** this.failures++)
    return { link: { status: 'reconnecting', error: message }, wait: wait * (0.75 + Math.random() / 2) }
  }

  /** Waits for `ms`, or until somebody wakes it. */
  private async pause(ms: number | null): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined
    await new Promise<void>((resolve) => {
      this.wake = resolve
      if (ms !== null) timer = setTimeout(resolve, ms)
    })
    clearTimeout(timer)
    this.wake = null
  }

  /** Runs one connection; returns why it ended. */
  private async listen(): Promise<unknown> {
    const attempt = new AbortController()
    this.attempt = attempt
    const silent = () => {
      natscopeLink.noAnswer()
      attempt.abort(new NoAnswerError('timeout'))
    }
    let silence = setTimeout(silent, SILENCE_MS)
    try {
      const request = { ...this.options.request(), browser: liveBrowser(this.takeOver) }
      this.takeOver = false
      for await (const event of liveClient.subscribe(request, { signal: attempt.signal })) {
        clearTimeout(silence)
        silence = setTimeout(silent, SILENCE_MS)
        if (!this.closed) this.receive(event)
      }
      return new NoAnswerError('cut')
    } catch (error) {
      return attempt.signal.reason instanceof NoAnswerError ? attempt.signal.reason : error
    } finally {
      clearTimeout(silence)
    }
  }

  private receive({ event }: LiveEvent): void {
    const { feed, onReload } = this.options
    switch (event.case) {
      case 'started':
        this.failures = 0
        feed.started(event.value)
        break
      case 'batch':
        feed.batch(event.value)
        break
      case 'stats':
        feed.stats(event.value)
        break
      case 'error': {
        const access = toAccessCheck(event.value.access)
        if (access) feed.denied(access.subject)
        else feed.setProblem(event.value.message)
        break
      }
      case 'reload':
        onReload(event.value.cause === LiveReload_Cause.MAPPINGS ? 'mappings' : 'schemas')
        break
      case 'connection':
        feed.setLink({ status: 'live', natsDown: !event.value.connected })
        break
    }
  }
}
