import { describe, it, expect, vi, beforeEach } from 'vitest'
import { AccessDeniedError } from '@/shared/domain/access'
import { AccessStatus } from '../gen/types/nats/nats_access_pb'

const publishMessageCall = vi.fn()

vi.mock('./grpc/clients', () => ({
  publishClient: { publishMessage: publishMessageCall },
}))

const { publishMessage, publishCoreMessage } = await import('./publish')

beforeEach(() => {
  vi.clearAllMocks()
  publishMessageCall.mockResolvedValue({ stream: 'HITS', sequence: 3n, duplicate: false })
})

const to = { stream: 'HITS', from_mapping: false }

describe('publishMessage', () => {
  it('names the stream, and asks for no ack where none comes', async () => {
    await publishMessage({ ...to, connection_id: 'conn-1', subject: 'orders.new', data: 'x', without_ack: true, from_mapping: true })

    expect(publishMessageCall.mock.calls[0][0]).toMatchObject({ stream: 'HITS', core: true, fromMapping: true })
  })

  it('sends a JSON body as a string', async () => {
    await publishMessage({ ...to, connection_id: 'conn-1', subject: 'orders.new', data: '{"id":9007199254740993}' })

    expect(publishMessageCall.mock.calls[0][0].data).toBe('{"id":9007199254740993}')
  })

  it('sends no body for a counter increment', async () => {
    await publishMessage({
      ...to,
      connection_id: 'conn-1',
      subject: 'hits.page',
      data: null,
      headers: { 'Nats-Incr': ['+1'] },
    })

    expect(publishMessageCall.mock.calls[0][0].data).toBe('')
    expect(publishMessageCall.mock.calls[0][0].headers).toEqual([{ name: 'Nats-Incr', values: ['+1'] }])
  })

  it('returns the counter total', async () => {
    publishMessageCall.mockResolvedValue({ stream: 'HITS', sequence: 3n, duplicate: false, counterValue: '12' })

    const res = await publishMessage({ ...to, connection_id: 'conn-1', subject: 'hits.page', data: null })

    expect(res.counter_value).toBe('12')
  })

  it('omits the counter total for plain messages', async () => {
    const res = await publishMessage({ ...to, connection_id: 'conn-1', subject: 'orders.new', data: '{}' })

    expect(res.counter_value).toBeUndefined()
  })
})

describe('publishCoreMessage', () => {
  it('sends the body as typed over core NATS', async () => {
    publishMessageCall.mockResolvedValue({ stream: '', sequence: 0n, duplicate: false })

    await publishCoreMessage({ connection_id: 'conn-1', subject: '_INBOX.x', data: 'pong', headers: { 'X-Trace': ['t', 'u'] } })

    expect(publishMessageCall.mock.calls[0][0]).toEqual(
      expect.objectContaining({ connectionId: 'conn-1', subject: '_INBOX.x', data: 'pong', headers: [{ name: 'X-Trace', values: ['t', 'u'] }], core: true }),
    )
  })

  it('fails with the reason the server gave', async () => {
    publishMessageCall.mockResolvedValue({ error: 'Failed to publish message: stream full' })

    await expect(publishCoreMessage({ connection_id: 'conn-1', subject: 'orders.x', data: '' })).rejects.toThrow('stream full')
  })

  it('fails with the refused permission when the server denies the publish', async () => {
    publishMessageCall.mockResolvedValue({
      error: 'Failed to publish message: no permission to publish to "secret.op"',
      access: { status: AccessStatus.DENIED, operation: 'publish', subject: 'secret.op' },
    })

    const failure = await publishCoreMessage({ connection_id: 'conn-1', subject: 'secret.op', data: '' }).catch((e: unknown) => e)
    expect(failure).toBeInstanceOf(AccessDeniedError)
    expect((failure as AccessDeniedError).access).toEqual({ status: 'denied', operation: 'publish', subject: 'secret.op' })
  })
})
