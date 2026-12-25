import { describe, it, expect } from 'vitest'
import { kvKeys } from '@/contexts/kv/application/queries/kvKeys'
import { streamKeys } from '@/contexts/streams'
import { createTestQueryClient } from '@/test/utils'
import { invalidateDecodedValues } from './invalidateDecodedValues'

describe('invalidateDecodedValues', () => {
  it('marks messages, KV values and KV histories as old, and nothing else', () => {
    const client = createTestQueryClient()
    const decoded = [
      streamKeys.messages('conn-1', 'ORDERS'),
      kvKeys.key('conn-2', 'CONFIG', 'limits'),
      kvKeys.history('conn-1', 'CONFIG', 'limits'),
    ]
    const others = [kvKeys.buckets('conn-1'), kvKeys.lists('conn-1', 'CONFIG'), streamKeys.detail('conn-1', 'ORDERS')]
    for (const key of [...decoded, ...others]) client.setQueryData(key, {})

    invalidateDecodedValues(client)

    expect(decoded.map((key) => client.getQueryState(key)?.isInvalidated)).toEqual([true, true, true])
    expect(others.map((key) => client.getQueryState(key)?.isInvalidated)).toEqual([false, false, false])
  })
})
