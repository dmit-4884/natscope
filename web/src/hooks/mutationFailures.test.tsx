import type { ReactNode } from 'react'
import { QueryClientProvider, type UseMutationResult } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const refusing = vi.hoisted(() => (module: object) =>
  Object.fromEntries(
    Object.entries(module).map(([name, value]) => [name, typeof value === 'function' && !/^[A-Z]|^(is|encode)/.test(name) ? () => Promise.reject(new Error('refused')) : value]),
  ))
vi.mock('@/utils/toast', () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn(), warning: vi.fn() } }))
vi.mock('@/api/bookmarks', async (original) => refusing(await original<object>()))
vi.mock('@/api/connections', async (original) => refusing(await original<object>()))
vi.mock('@/api/management', async (original) => refusing(await original<object>()))
vi.mock('@/api/mappings', async (original) => refusing(await original<object>()))
vi.mock('@/api/protoSources', async (original) => refusing(await original<object>()))
vi.mock('@/contexts/messages/application/queries/storedMessage', async (original) => ({ ...(await original<object>()), readStored: vi.fn().mockResolvedValue({}) }))

import * as bookmarks from '@/contexts/bookmarks'
import * as connection from '@/contexts/connection'
import * as kv from '@/contexts/kv'
import * as mappings from '@/contexts/mappings'
import * as messages from '@/contexts/messages'
import * as objects from '@/contexts/objects'
import * as streams from '@/contexts/streams'
import { toast } from '@/utils/toast'
import { createQueryClient } from './queryClient'

// Each hook with something to send; only the refusal matters.
const hooks: [string, () => unknown, unknown][] = [
  ['delete the message', () => messages.useDeleteMessage('c', 's'), { message: { sequence: 1 }, secure: false }],
  ['add the bookmark', () => bookmarks.useCreateBookmark('c'), {}],
  ['save the note', () => bookmarks.useSetBookmarkNote('c'), { id: 'b', note: 'n' }],
  ['delete the bookmark', () => bookmarks.useDeleteBookmark('c'), 'b'],
  ['create stream', () => streams.useCreateStream('c'), {}],
  ['update stream', () => streams.useUpdateStream('c'), { name: 's', config: {} }],
  ['delete stream', () => streams.useDeleteStream('c'), 's'],
  ['purge stream', () => streams.usePurgeStream('c'), { name: 's' }],
  ['seal stream', () => streams.useSealStream('c'), 's'],
  ['create consumer', () => streams.useCreateConsumer('c', 's'), {}],
  ['update consumer', () => streams.useUpdateConsumer('c', 's'), { name: 'w', config: {} }],
  ['delete consumer', () => streams.useDeleteConsumer('c', 's'), 'w'],
  ['create KV bucket', () => kv.useCreateKVBucket('c'), {}],
  ['update KV bucket', () => kv.useUpdateKVBucket('c'), { bucket: 'b', changes: {}, expectedInfo: '' }],
  ['clear KV bucket', () => kv.usePurgeKVBucket('c'), 'b'],
  ['delete KV bucket', () => kv.useDeleteKVBucket('c'), 'b'],
  ['save key', () => kv.useSaveKVKey('c', 'b'), { key: 'k', value: 'v' }],
  ['delete key', () => kv.useDeleteKVKey('c', 'b'), { key: 'k', revision: 1 }],
  ['purge key', () => kv.usePurgeKVKey('c', 'b'), { key: 'k', revision: 1 }],
  ['create object bucket', () => objects.useCreateObjectBucket('c'), {}],
  ['delete object bucket', () => objects.useDeleteObjectBucket('c'), 'b'],
  ['seal object bucket', () => objects.useSealObjectBucket('c'), 'b'],
  ['delete object', () => objects.useDeleteObject('c', 'b'), 'o'],
  ['save the sidebar order', () => connection.useUpdateSidebarLayout('c', 'streams'), { kind: 'pin', name: 's', pinned: true }],
  ['delete the connection', () => connection.useDeleteConnection(), { id: 'c' }],
  ['save the mapping', () => mappings.useUpdateMapping(), { id: 'm', patch: {} }],
]

describe('a refused write', () => {
  beforeEach(() => void vi.mocked(toast.error).mockClear())

  it.each(hooks)('says once that it failed to %s', async (action, useHook, variables) => {
    const client = createQueryClient()
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
    const { result } = renderHook(() => useHook() as UseMutationResult<unknown, Error, unknown>, { wrapper })

    await act(() => result.current.mutateAsync(variables).catch(() => undefined))

    expect(vi.mocked(toast.error).mock.calls).toEqual([[`Failed to ${action}: refused`]])
  })
})
