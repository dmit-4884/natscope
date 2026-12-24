import { describe, expect, it } from 'vitest'
import type { KVKeyList, KVKeysQuery } from '@/types/management'
import { changeList, parseKeySearch, type KeyChange } from './keyList'

const ALL: KVKeysQuery = { filter: '', contains: '', deleted: false, limit: 1000 }
const list = (names: string[], total = names.length): KVKeyList => ({
  keys: names.map((name) => ({ name, operation: 'put' })),
  total,
  incomplete: false,
})
const names = ({ keys }: KVKeyList) => keys.map((key) => (key.operation === 'put' ? key.name : `${key.name} ${key.operation}`))
const put = (key: string): KeyChange => ({ key, operation: 'put' })
const del = (key: string): KeyChange => ({ key, operation: 'delete' })

describe('parseKeySearch', () => {
  it('sends a pattern to NATS and looks for any other text in the names', () => {
    expect(parseKeySearch(' orders.* ')).toEqual({ filter: 'orders.*', contains: '' })
    expect(parseKeySearch('orders.>')).toEqual({ filter: 'orders.>', contains: '' })
    expect(parseKeySearch('s.12')).toEqual({ filter: '', contains: 's.12' })
    expect(parseKeySearch('')).toEqual({ filter: '', contains: '' })
  })

  it.each(['s.12*', 'a.>.b', 'a..*', '*.'])('knows that %s is no pattern', (text) => {
    expect(parseKeySearch(text)).toBeNull()
  })
})

describe('changeList', () => {
  it('keeps a written key in its place and puts a new one where its name belongs', () => {
    const before = list(['a', 'c'])
    expect(changeList(before, ALL, [put('a')])).toEqual({ list: before, isExact: true })
    const { list: after } = changeList(before, ALL, [put('b'), put('d')])
    expect(names(after)).toEqual(['a', 'b', 'c', 'd'])
    expect(after.total).toBe(4)
  })

  it('drops a deleted key, or marks it where those are shown', () => {
    expect(names(changeList(list(['a', 'b']), ALL, [del('a'), del('nobody')]).list)).toEqual(['b'])
    const marked = changeList(list(['a', 'b']), { ...ALL, deleted: true }, [del('a')]).list
    expect(names(marked)).toEqual(['a delete', 'b'])
    expect(marked.total).toBe(2)
    expect(names(changeList(marked, { ...ALL, deleted: true }, [put('a')]).list)).toEqual(['a', 'b'])
  })

  it('leaves out what the search does not match', () => {
    expect(names(changeList(list(['orders.1']), { ...ALL, contains: 'ORD' }, [put('orders.2'), put('users.1')]).list)).toEqual(['orders.1', 'orders.2'])
    expect(names(changeList(list(['orders.1']), { ...ALL, filter: 'orders.*' }, [put('orders.2'), put('orders.eu.1')]).list)).toEqual(['orders.1', 'orders.2'])
  })

  it('does not guess about keys past the end of a cut list', () => {
    const cut = list(['a', 'c'], 10)
    expect(changeList(cut, { ...ALL, limit: 2 }, [put('x')])).toEqual({ list: cut, isExact: false })
    expect(changeList(cut, { ...ALL, limit: 2 }, [del('x')])).toEqual({ list: cut, isExact: false })
    const { list: after, isExact } = changeList(cut, { ...ALL, limit: 2 }, [put('b')])
    expect({ names: names(after), total: after.total, isExact }).toEqual({ names: ['a', 'b'], total: 11, isExact: true })
  })
})
