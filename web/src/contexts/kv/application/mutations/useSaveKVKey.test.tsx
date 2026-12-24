import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import { act, renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Code, ConnectError } from '@connectrpc/connect'
import { ErrorInfoSchema } from '@/gen/google/rpc/error_details_pb'
import * as api from '@/api/management'
import { NoAnswerError } from '@/api/grpc/noAnswer'
import type { KVEntry } from '@/types/management'
import { toast } from '@/utils/toast'
import { useKVKey } from '../queries'
import { useSaveKVKey, type KeyWrite } from './useSaveKVKey'

vi.mock('@/utils/toast', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/api/management', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/management')>()),
  getKVKey: vi.fn(),
  putKVKey: vi.fn(),
}))

const entry = (value: string, revision: number, more: Partial<KVEntry> = {}): KVEntry => ({
  bucket: 'CONFIG', key: 'flag', value: btoa(value), revision, created: 0, operation: 'put', ...more,
})
const lostAnswer = () => new ConnectError('lost', Code.Unavailable, undefined, undefined, new NoAnswerError('unreachable'))
const noKey = () => new ConnectError('none', Code.NotFound, undefined, [{ desc: ErrorInfoSchema, value: { reason: 'NATS_KEY_NOT_FOUND' } }])

async function save(write: KeyWrite) {
  const client = new QueryClient()
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  const { result } = renderHook(() => useSaveKVKey('c1', 'CONFIG'), { wrapper })
  return act(() => result.current.mutateAsync(write).catch(() => null))
}

describe('useSaveKVKey', () => {
  beforeEach(() => {
    vi.resetAllMocks()
  })

  it('loads the current value after a refused save, so the edit can be redone on it', async () => {
    vi.mocked(api.getKVKey).mockResolvedValueOnce(entry('v1', 1)).mockResolvedValue(entry('v2', 2))
    vi.mocked(api.putKVKey).mockRejectedValue(new Error('The value changed since you loaded it'))
    const client = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000 } } })
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
    const { result } = renderHook(() => ({ entry: useKVKey('c1', 'CONFIG', 'flag'), save: useSaveKVKey('c1', 'CONFIG') }), { wrapper })
    await waitFor(() => expect(result.current.entry.data?.revision).toBe(1))

    await act(async () => {
      await result.current.save.mutateAsync({ key: 'flag', value: 'mine', expectedRevision: 1 }).catch(() => undefined)
    })

    await waitFor(() => expect(result.current.entry.data?.revision).toBe(2))
    expect(toast.error).toHaveBeenCalledWith('Failed to save key: The value changed since you loaded it')
  })

  it.each([
    ['an edit', { key: 'flag', value: 'mine\r\n', expectedRevision: 27 }],
    ['a new key', { key: 'flag', value: 'mine\r\n', createOnly: true }],
    ['bytes', { key: 'flag', value: new TextEncoder().encode('mine\r\n'), expectedRevision: 27 }],
  ])('recognizes %s that was stored although the answer was lost', async (_, write) => {
    vi.mocked(api.putKVKey).mockRejectedValue(lostAnswer())
    vi.mocked(api.getKVKey).mockResolvedValue(entry('mine\r\n', 28))

    expect(await save(write)).toEqual({ revision: 28, wasThere: true })
    expect(toast.success).toHaveBeenCalledWith('Key "flag" holds your value already (revision 28)')
    expect(toast.error).not.toHaveBeenCalled()
  })

  it.each([
    ['the key still holds revision 27, so nothing was saved', entry('old', 27)],
    ['the key holds revision 28 now. It is not your value', entry('theirs', 28)],
    ['the key is not in the bucket, so nothing was saved', null],
  ])('says after a lost answer that %s', async (text, current) => {
    vi.mocked(api.putKVKey).mockRejectedValue(lostAnswer())
    if (current) vi.mocked(api.getKVKey).mockResolvedValue(current)
    else vi.mocked(api.getKVKey).mockRejectedValue(noKey())

    expect(await save({ key: 'flag', value: 'mine', expectedRevision: 27 })).toBeNull()
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining(text))
  })

  it('leaves the outcome open when nothing answers', async () => {
    vi.mocked(api.putKVKey).mockRejectedValue(lostAnswer())
    vi.mocked(api.getKVKey).mockRejectedValue(lostAnswer())

    await save({ key: 'flag', value: 'mine', expectedRevision: 27 })
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('it is unknown whether the request to save key went through'))
  })

  it('does not take a value with another life for the one it wrote', async () => {
    vi.mocked(api.putKVKey).mockRejectedValue(new Error('denied'))
    vi.mocked(api.getKVKey).mockResolvedValue(entry('same', 27, { ttl: 60_000_000_000 }))

    expect(await save({ key: 'flag', value: 'same', expectedRevision: 27 })).toBeNull()
    expect(toast.error).toHaveBeenCalledWith('Failed to save key: denied')
  })

  it('compares a Protobuf value as it decodes, and calls a difference possible at most', async () => {
    const value = { messageType: 'shop.Order', sourceId: 's', json: '{ "b": 2, "a": 1 }' }
    const decoded = (data: unknown) =>
      entry('\x08', 28, { decoded: { data, messageType: 'shop.Order', sourceId: 's', auto: false, notes: { status: 'complete', validBytes: 1, issueCount: 0, issues: [] } } })
    vi.mocked(api.putKVKey).mockRejectedValue(lostAnswer())
    vi.mocked(api.getKVKey).mockResolvedValueOnce(decoded({ a: 1, b: 2 })).mockResolvedValueOnce(decoded({ a: 1 }))

    expect(await save({ key: 'flag', value, expectedRevision: 27 })).toEqual({ revision: 28, wasThere: true })
    await save({ key: 'flag', value, expectedRevision: 27 })
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('It may be your value: look at it before you save again'))
  })
})
