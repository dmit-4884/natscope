import { MutationObserver, QueryClient } from '@tanstack/react-query'
import { describe, it, expect, vi } from 'vitest'
import { act, renderHook } from '@/test/utils'
import { getPublishDraftEntry, setLastPattern } from './streamTabState/publishDraftStore'
import { getRequestDraft, patchRequestDraft } from './requestDraftStore'
import { useMessagesViewEntry } from './streamTabState/messagesViewStore'
import { endSession, forgetConnectionData } from './session'

vi.hoisted(() => {
  const items = new Map<string, string>()
  const storage = {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  }
  vi.stubGlobal('localStorage', storage)
  vi.stubGlobal('sessionStorage', storage)
})

const scope = { connectionUrl: 'nats://a', streamName: 'ORDERS' }

async function usedConnection() {
  const client = new QueryClient()
  await new MutationObserver(client, { mutationKey: ['request', 'conn-1'], mutationFn: async () => 'reply', gcTime: Infinity }).mutate()
  setLastPattern(scope, 'orders.*')
  patchRequestDraft('conn-1', { subject: 'svc.echo' })
  const view = renderHook(() => useMessagesViewEntry(scope))
  act(() => view.result.current[1]({ selectedMessage: { id: 'history-42', sequence: 42, subject: 'orders.eu', timestamp: 0, data_base64: '', data_size: 0 } }))
  const requests = () => client.getMutationCache().findAll({ mutationKey: ['request'] }).length
  expect(requests()).toBe(1)
  return { client, requests, selected: () => view.result.current[0].selectedMessage }
}

describe('session', () => {
  it('forgets the open message and the requests of a connection that may reach another account, and keeps the drafts', async () => {
    const { client, requests, selected } = await usedConnection()

    act(() => forgetConnectionData(client))

    expect(requests()).toBe(0)
    expect(selected()).toBeNull()
    expect(getPublishDraftEntry(scope).lastPattern).toBe('orders.*')
    expect(getRequestDraft('conn-1').subject).toBe('svc.echo')
  })

  it('drops the drafts too when the session ends', async () => {
    const { client, requests, selected } = await usedConnection()

    act(() => endSession(client))

    expect(requests()).toBe(0)
    expect(selected()).toBeNull()
    expect(getPublishDraftEntry(scope).lastPattern).toBe('')
    expect(getRequestDraft('conn-1').subject).toBe('')
  })
})
