import { describe, it, expect } from 'vitest'
import { streamKeys } from '@/contexts/streams'
import { createTestQueryClient } from '@/test/utils'
import { dropCachedMessage } from './dropCachedMessage'

const pages = (...lists: number[][]) => ({
  pages: lists.map((sequences) => ({ messages: sequences.map((sequence) => ({ sequence })), has_more: true, next_seq: 1 })),
  pageParams: lists.map(() => null),
})

describe('dropCachedMessage', () => {
  it('takes the message out of every page of its stream, and has them read again', () => {
    const client = createTestQueryClient()
    const list = [...streamKeys.messages('conn-1', 'ORDERS'), 'pages', {}, 50]
    const open = [...streamKeys.messages('conn-1', 'ORDERS'), 'stored', { sequence: 9 }]
    const other = [...streamKeys.messages('conn-1', 'USERS'), 'pages', {}, 50]
    client.setQueryData(list, pages([9, 8], [7, 6]))
    client.setQueryData(open, { sequence: 9 })
    client.setQueryData(other, pages([7]))

    dropCachedMessage(client, 'conn-1', 'ORDERS', 7)

    expect(client.getQueryData(list)).toEqual(pages([9, 8], [6]))
    expect(client.getQueryState(list)?.isInvalidated).toBe(true)
    expect(client.getQueryData(open)).toEqual({ sequence: 9 })
    expect(client.getQueryData(other)).toEqual(pages([7]))
  })
})
