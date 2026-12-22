import { describe, expect, it } from 'vitest'
import { parseServerUrls } from './serverUrls'

describe('parseServerUrls', () => {
  it('sends trimmed servers and splits a comma-separated entry', () => {
    expect(parseServerUrls([' nats://a:4222 ', '', 'b:4222, nats://[::1]:4222'])).toEqual({
      urls: ['nats://a:4222', 'b:4222', 'nats://[::1]:4222'],
      errors: [undefined, undefined, undefined],
      valid: true,
    })
  })

  it('puts the message at the entry that is wrong', () => {
    const { errors, valid } = parseServerUrls(['nats://a:4222', 'http://b'])
    expect(valid).toBe(false)
    expect(errors).toEqual([undefined, expect.stringContaining('nats://host:port')])
  })

  it.each([[['', ' ']], [[',']], [['', ' , ']]])('asks for a server when %j names none', (entries) => {
    const { errors, valid } = parseServerUrls(entries)
    expect(valid).toBe(false)
    expect(errors[0]).toBe('Add at least one server URL')
  })
})
