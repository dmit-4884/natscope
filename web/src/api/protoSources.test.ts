import { create } from '@bufbuild/protobuf'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { UpdateSourceResponseSchema } from '@/gen/services/grpc/proto/v1/sources/proto_sources_service_pb'
import { sourcesClient } from './grpc/clients'
import { updateProtoSource } from './protoSources'

vi.mock('./grpc/clients', () => ({ sourcesClient: { updateSource: vi.fn() } }))

describe('updateProtoSource', () => {
  beforeEach(() => {
    vi.mocked(sourcesClient.updateSource).mockReset().mockResolvedValue(create(UpdateSourceResponseSchema, { source: { id: 's' } }))
  })

  it('tells a list to clear from one to leave alone', async () => {
    await updateProtoSource('s', { importRoots: [] })
    const sent = vi.mocked(sourcesClient.updateSource).mock.lastCall![0]
    expect(sent.importRoots).toEqual({ values: [] })
    expect(sent.excludePrefixes).toBeUndefined()
  })
})
