import { QueryClient } from '@tanstack/react-query'
import { describe, it, expect } from 'vitest'
import { streamKeys } from '@/contexts/streams'
import { dropCachedMessage } from './dropCachedMessage'

const page = (...sequences: number[]) => ({ messages: sequences.map((sequence) => ({ sequence })), has_more: true, next_seq: 1 })

describe('dropCachedMessage', () => {
  it('takes the message out of the pages of its stream without a new read time, and marks them as old', () => {
    const client = new QueryClient()
    const messages = [...streamKeys.messages('conn-1', 'ORDERS'), null, 50]
    const single = [...streamKeys.messages('conn-1', 'ORDERS'), 'seq', 8]
    const other = [...streamKeys.messages('conn-1', 'USERS'), null, 50]
    client.setQueryData(messages, page(9, 8, 7), { updatedAt: 123 })
    client.setQueryData(single, { sequence: 8 })
    client.setQueryData(other, page(8))

    dropCachedMessage(client, 'conn-1', 'ORDERS', 8)

    expect(client.getQueryData(messages)).toEqual(page(9, 7))
    expect(client.getQueryState(messages)).toMatchObject({ dataUpdatedAt: 123, isInvalidated: true })
    expect(client.getQueryState(single)?.isInvalidated).toBe(true)
    expect(client.getQueryData(other)).toEqual(page(8))
  })
})
