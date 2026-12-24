import { describe, expect, it, vi } from 'vitest'
import { Code, ConnectError } from '@connectrpc/connect'
import type { Message } from '@/types/nats'
import { withFullPayloads } from './fullPayloads'

const message = (sequence: number, truncated = false): Message =>
  ({ sequence, subject: 'orders.new', data_base64: truncated ? 'clipped' : 'full', data_size: 1, timestamp: 0, truncated: truncated || undefined }) as Message

const open = new AbortController().signal

describe('withFullPayloads', () => {
  it('loads only the clipped messages and keeps the order', async () => {
    const load = vi.fn(({ sequence }: { sequence: number }) => Promise.resolve(message(sequence)))
    const result = await withFullPayloads([message(3), message(2, true), message(1, true)], load, open)

    expect(load.mock.calls.map(([{ sequence }]) => sequence).sort()).toEqual([1, 2])
    expect(result.messages.map((m) => [m.sequence, m.data_base64])).toEqual([[3, 'full'], [2, 'full'], [1, 'full']])
    expect(result.missing).toBe(0)
  })

  it('counts a message the stream has dropped and keeps its preview', async () => {
    const result = await withFullPayloads([message(1, true)], () => Promise.reject(new ConnectError('gone', Code.NotFound)), open)
    expect(result.messages[0].data_base64).toBe('clipped')
    expect(result.missing).toBe(1)
  })

  it('fails on any other error instead of exporting a clipped payload', async () => {
    await expect(withFullPayloads([message(1, true)], () => Promise.reject(new ConnectError('down', Code.Unavailable)), open)).rejects.toThrow('down')
  })

  const many = Array.from({ length: 40 }, (_, i) => message(i + 1, true))

  it('asks for no more messages once one of them fails', async () => {
    const load = vi.fn(({ sequence }: { sequence: number }) =>
      sequence === 1 ? Promise.reject(new ConnectError('down', Code.Unavailable)) : Promise.resolve(message(sequence)))
    await expect(withFullPayloads(many, load, open)).rejects.toThrow('down')
    await new Promise((resolve) => setTimeout(resolve))
    expect(load.mock.calls.length).toBeLessThan(many.length)
  })

  it('stops when it is aborted', async () => {
    const controller = new AbortController()
    const load = vi.fn(async ({ sequence }: { sequence: number }) => {
      controller.abort()
      return message(sequence)
    })
    await expect(withFullPayloads(many, load, controller.signal)).rejects.toBeDefined()
    expect(load.mock.calls.length).toBeLessThan(many.length)
  })
})
