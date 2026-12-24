import { describe, it, expect } from 'vitest'
import { isGap, type FeedRow, type LiveMessage } from '@/contexts/live'
import { filterReceived, publishSubjectError, subscribeSubjectError } from './subscribeUtils'

describe('subscribeSubjectError', () => {
  it('accepts literal subjects and whole-token wildcards', () => {
    for (const s of ['orders', 'orders.*', 'orders.>', '>', '*.created', '$JS.EVENT.>']) {
      expect(subscribeSubjectError(s), s).toBeNull()
    }
  })

  it('explains what is wrong with a malformed pattern', () => {
    expect(subscribeSubjectError('')).toBe('Enter a subject')
    expect(subscribeSubjectError('orders created')).toBe('A subject cannot contain spaces')
    expect(subscribeSubjectError('orders..x')).toBe('A subject cannot have empty tokens')
    expect(subscribeSubjectError('orders.>.x')).toBe('> must be the last token')
    expect(subscribeSubjectError('orders.ab*')).toBe('Wildcards must fill a whole token, like orders.* or orders.>')
    expect(subscribeSubjectError('orders.\u0001')).toBe('A subject cannot contain control characters')
    expect(publishSubjectError('orders.\u007f')).toBe('A subject cannot contain control characters')
  })
})

describe('publishSubjectError', () => {
  it('rejects wildcards', () => {
    expect(publishSubjectError('orders.new')).toBeNull()
    expect(publishSubjectError('orders.*')).toBe('Publish to a literal subject, without * or > wildcards')
  })
})


describe('filterReceived', () => {
  const msg = (subject: string, text: string): LiveMessage => ({
    id: subject,
    subject,
    timestamp: 0,
    data_base64: btoa(text),
    data_size: text.length,
  })
  const subjects = (rows: FeedRow[]) => rows.map((row) => (isGap(row) ? row.gap : row.subject))
  const messages = [msg('orders.new', '{"id":42}'), msg('audit.login', 'user=bob')]

  it('matches the subject or the payload text, case-insensitively', () => {
    expect(subjects(filterReceived(messages, 'ORDERS'))).toEqual(['orders.new'])
    expect(subjects(filterReceived(messages, 'bob'))).toEqual(['audit.login'])
    expect(filterReceived(messages, '')).toBe(messages)
  })

  it('matches the decoded payload the feed shows', () => {
    const decoded: LiveMessage = { ...msg('orders.proto', '\u0008\u0001'), decoded: { orderId: 'ord-123' } }
    expect(filterReceived([decoded], 'orderid')).toEqual([decoded])
    expect(filterReceived([decoded], 'ord-123')).toEqual([decoded])
  })

  it('leaves out muted subjects', () => {
    expect(subjects(filterReceived(messages, '', null, ['audit.>']))).toEqual(['orders.new'])
    expect(filterReceived(messages, 'bob', null, ['audit.login'])).toEqual([])
  })

  it('narrows to one subject', () => {
    expect(subjects(filterReceived(messages, '', 'audit.login'))).toEqual(['audit.login'])
  })

  it('shows the gaps only among all the messages', () => {
    const rows: FeedRow[] = [messages[0], { id: 'g', gap: 'overflow', count: 3 }, messages[1]]
    expect(filterReceived(rows, '')).toBe(rows)
    expect(subjects(filterReceived(rows, 'o'))).toEqual(['orders.new', 'audit.login'])
  })
})
