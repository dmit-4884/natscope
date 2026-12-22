import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FramingKind } from '../gen/types/proto/proto_codec_pb'

const batchSaveCall = vi.fn()

vi.mock('./grpc/clients', () => ({ mappingsClient: { batchSaveMappings: batchSaveCall } }))

const { importMappings } = await import('./mappings')

beforeEach(() => {
  vi.clearAllMocks()
  batchSaveCall.mockResolvedValue({ created: 1, updated: 2 })
})

describe('importMappings', () => {
  it('sends the imported rows alone, the last one of a repeated target', async () => {
    const result = await importMappings([
      { pattern: 'users.*', messageType: 'shop.User', sourceId: 'src-1' },
      { pattern: 'users.*', messageType: 'shop.User', sourceId: 'src-2' },
      { pattern: ' users.* ', messageType: 'shop.UserV2', sourceId: 'src-1', framing: { kind: FramingKind.GRPC } },
    ])

    expect(result).toEqual({ created: 1, updated: 2 })
    expect(batchSaveCall).toHaveBeenCalledTimes(1)
    expect(batchSaveCall.mock.lastCall?.[0].mappings).toMatchObject([
      { pattern: ' users.* ', messageType: 'shop.UserV2', sourceId: 'src-1', framing: { kind: FramingKind.GRPC } },
      { pattern: 'users.*', messageType: 'shop.User', sourceId: 'src-2' },
    ])
  })

  it('refuses a row without a source', async () => {
    await expect(importMappings([{ pattern: 'a.>', messageType: 'x.Y', sourceId: '' }])).rejects.toThrow('sourceId')
    expect(batchSaveCall).not.toHaveBeenCalled()
  })
})
