import { describe, it, expect } from 'vitest'
import { resolveConnectionStatus, type ConnectionStatusInput } from './ConnectionStatus'

const settled: ConnectionStatusInput = { isPending: false, hasError: false, isNatscopeDown: false, isLinkLost: false }

describe('resolveConnectionStatus', () => {
  it.each<[string, Partial<ConnectionStatusInput>, string]>([
    ['the first check runs', { isPending: true }, 'connecting'],
    ['the server reports it is up', { reported: 'connected' }, 'connected'],
    ['NATS keeps silent', { reported: 'not_responding' }, 'not_responding'],
    ['natscope reconnects', { reported: 'reconnecting' }, 'reconnecting'],
    ['the server reports it is down', { reported: 'disconnected' }, 'disconnected'],
    ['nothing is known', {}, 'disconnected'],
    ['the check failed after an earlier good one', { reported: 'connected', hasError: true }, 'disconnected'],
    ['the check failed because the link broke', { hasError: true, isLinkLost: true }, 'reconnecting'],
    ['natscope itself is down', { reported: 'connected', hasError: true, isNatscopeDown: true }, 'natscope_down'],
  ])('when %s', (_name, input, status) => {
    expect(resolveConnectionStatus({ ...settled, ...input })).toBe(status)
  })
})
