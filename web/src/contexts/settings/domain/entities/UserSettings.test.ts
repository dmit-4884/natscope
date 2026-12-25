import { describe, it, expect } from 'vitest'
import { UserSettings } from './UserSettings'

describe('UserSettings', () => {
  it('fromApi fills defaults when fields missing', () => {
    const s = UserSettings.fromApi({})
    expect(s.messages.defaultPageSize).toBe(50)
    expect(s.live.maxDisplayRate).toBe(0)
    expect(s.display.density).toBe('comfortable')
    expect(s.publish.publishTimeoutSec).toBe(10)
  })

  it('fromApi preserves provided values', () => {
    const s = UserSettings.fromApi({
      messages: { fetchMethod: 'consumer', defaultPageSize: 200 },
      live: { maxDisplayRate: 7 },
      display: { density: 'compact' },
      publish: { publishTimeoutSec: 30 },
    })
    expect(s.messages.fetchMethod).toBe('consumer')
    expect(s.messages.defaultPageSize).toBe(200)
    expect(s.live.maxDisplayRate).toBe(7)
    expect(s.display.density).toBe('compact')
    expect(s.publish.publishTimeoutSec).toBe(30)
  })

  it('default reads through a consumer', () => {
    const s = UserSettings.default()
    expect(s.messages.fetchMethod).toBe('consumer')
  })
})
