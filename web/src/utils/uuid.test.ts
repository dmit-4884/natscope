import { describe, expect, it, vi } from 'vitest'
import { randomUuid } from './uuid'

describe('randomUuid', () => {
  it('makes version 4 UUIDs without crypto.randomUUID', () => {
    vi.spyOn(crypto, 'randomUUID').mockImplementation(() => {
      throw new TypeError('crypto.randomUUID is not a function')
    })
    const made = Array.from({ length: 50 }, randomUuid)
    for (const uuid of made) expect(uuid).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(new Set(made).size).toBe(50)
  })
})
