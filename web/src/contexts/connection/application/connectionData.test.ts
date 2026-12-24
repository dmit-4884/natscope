import { MutationObserver, QueryClient } from '@tanstack/react-query'
import { describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@/test/utils'
import { CONNECTION_QUERY_PREFIX } from '@/hooks/useConnectionQuery'
import { useStreamEditDraft } from '@/stores/drafts/editorDrafts'
import { useMessagesView, useOpenMessage } from '@/stores/drafts/messagesView'
import { loadPublishDraft, unsentMessages } from '@/stores/drafts/publishDraft'
import { getRequestDraft, patchRequestDraft } from '@/stores/drafts/requestDraft'
import * as connectionsApi from '@/api/connections'
import type { SavedConnection } from '@/api/connections'
import { connectionMoved, forgetMovedConnections } from './connectionData'

vi.mock('@/api/connections', async (original) => ({ ...(await original<object>()), getConnections: vi.fn() }))

async function usedConnection(client: QueryClient, connectionId: string) {
  const scope = { connectionId, streamName: 'ORDERS' }
  const mutationKey = ['request', connectionId]
  await new MutationObserver(client, { mutationKey, mutationFn: async () => 'reply', gcTime: Infinity }).mutate()
  client.setQueryData([CONNECTION_QUERY_PREFIX, connectionId, 'messages', 'ORDERS'], ['read'])
  loadPublishDraft(scope, 'orders.*', { messageJson: '{"typed":1}' })
  patchRequestDraft(connectionId, { subject: 'svc.echo' })
  const { result } = renderHook(() => ({ view: useMessagesView(scope), open: useOpenMessage(scope), edit: useStreamEditDraft(scope) }))
  act(() => {
    result.current.view[1]({ limit: 25, mode: 'realtime' })
    result.current.open.select({ id: 'history-1', sequence: 1, subject: 's', timestamp: 0, data_base64: '', data_size: 0 })
    result.current.edit.patch({ isEditing: true })
  })
  return () => ({
    requests: client.getMutationCache().findAll({ mutationKey }).length,
    data: client.getQueryData([CONNECTION_QUERY_PREFIX, connectionId, 'messages', 'ORDERS']),
    limit: result.current.view[0].limit,
    mode: result.current.view[0].mode,
    openMessage: result.current.open.selected?.id,
    isEditing: result.current.edit.value.isEditing,
    message: unsentMessages(connectionId)[0]?.message.messageJson,
    request: getRequestDraft(connectionId).subject,
  })
}

describe('a connection that leads elsewhere now', () => {
  it('forgets what came through it and keeps what the user wrote and chose, for that connection only', async () => {
    const client = new QueryClient()
    const moved = await usedConnection(client, 'c1')
    const other = await usedConnection(client, 'c2')
    const before = other()

    act(() => connectionMoved(client, 'c1'))

    expect(moved()).toEqual({
      requests: 0,
      data: undefined,
      limit: 25,
      mode: 'realtime',
      openMessage: undefined,
      isEditing: false,
      message: '{"typed":1}',
      request: 'svc.echo',
    })
    expect(before).toEqual({ requests: 1, data: ['read'], limit: 25, mode: 'realtime', openMessage: 'history-1', isEditing: true, message: '{"typed":1}', request: 'svc.echo' })
    expect(other()).toEqual(before)
  })

  it('is told from the ones that an import only renamed or left alone', async () => {
    const client = new QueryClient()
    const saved = (id: string, more: Partial<SavedConnection> = {}): SavedConnection => ({
      id, name: id, urls: ['nats://h:4222'], readOnly: false, createdAt: 0, updatedAt: 0, ...more,
    })
    const [moved, other] = [await usedConnection(client, 'c1'), await usedConnection(client, 'c2')]
    vi.mocked(connectionsApi.getConnections).mockResolvedValue([
      saved('c1', { urls: ['nats://elsewhere:4222'] }), saved('c2', { description: 'new', updatedAt: 1 }),
    ])

    await act(() => forgetMovedConnections(client, [saved('c1'), saved('c2'), saved('deleted')]))

    expect(moved().isEditing).toBe(false)
    expect(other().isEditing).toBe(true)
  })
})
