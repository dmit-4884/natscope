import { beforeEach, describe, expect, it, vi } from 'vitest'
import { create } from '@bufbuild/protobuf'
import { SubjectMappingSchema } from '../gen/types/mappings/mappings_mapping_pb'
import { FramingKind } from '../gen/types/proto/proto_codec_pb'

const listCall = vi.fn()
const batchSaveCall = vi.fn()

vi.mock('./grpc/clients', () => ({
  mappingsClient: { listMappings: listCall, batchSaveMappings: batchSaveCall },
}))

const { importMappings } = await import('./mappings')

const existing = [
  create(SubjectMappingSchema, { id: 'm1', pattern: 'orders.>', messageType: 'shop.Order', sourceId: 'src-1', framing: { kind: FramingKind.GRPC } }),
  create(SubjectMappingSchema, { id: 'm2', pattern: 'users.*', messageType: 'shop.User', sourceId: 'src-1' }),
]

const saved = () =>
  (batchSaveCall.mock.lastCall?.[0].mappings as { pattern: string; messageType: string; sourceId: string }[]).map(
    ({ pattern, messageType, sourceId }) => `${pattern} ${messageType} ${sourceId}`,
  )

beforeEach(() => {
  vi.clearAllMocks()
  listCall.mockResolvedValue({ mappings: existing, totalSize: 2n, nextPageToken: '' })
  batchSaveCall.mockResolvedValue({ created: 1, updated: 2, deleted: 0 })
})

describe('importMappings', () => {
  it('keeps the mappings the file does not mention', async () => {
    await importMappings([{ pattern: 'refunds.>', messageType: 'shop.Refund', sourceId: 'src-1' }])

    expect(batchSaveCall).toHaveBeenCalledTimes(1)
    expect(saved()).toEqual(['orders.> shop.Order src-1', 'users.* shop.User src-1', 'refunds.> shop.Refund src-1'])
    expect(batchSaveCall.mock.lastCall?.[0].mappings[0].framing).toMatchObject({ kind: FramingKind.GRPC })
  })

  it('updates the mapping with the same pattern and source, and adds one for another source', async () => {
    await importMappings([
      { pattern: 'users.*', messageType: 'shop.UserV2', sourceId: 'src-1' },
      { pattern: 'users.*', messageType: 'shop.User', sourceId: 'src-2' },
    ])

    expect(saved()).toEqual(['orders.> shop.Order src-1', 'users.* shop.UserV2 src-1', 'users.* shop.User src-2'])
  })

  it('imports nothing when the existing mappings cannot be read in full', async () => {
    listCall.mockResolvedValue({ mappings: existing, totalSize: 5n, nextPageToken: '' })

    await expect(importMappings([{ pattern: 'a.>', messageType: 'x.Y', sourceId: 'src-1' }])).rejects.toThrow('2 of 5')
    expect(batchSaveCall).not.toHaveBeenCalled()
  })
})
