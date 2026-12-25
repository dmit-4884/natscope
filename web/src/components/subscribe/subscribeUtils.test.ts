import { describe, it, expect } from 'vitest'
import { isGap, type FeedRow, type LiveMessage } from '@/contexts/live'
import { filterReceived } from './subscribeUtils'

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
