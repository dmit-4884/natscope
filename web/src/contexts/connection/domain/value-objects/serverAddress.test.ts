import { describe, expect, it } from 'vitest'
import { leadsTo } from './serverAddress'

describe('leadsTo', () => {
  it.each([
    ['nats://a:4222', 'nats://a:4222'],
    ['A', 'nats://a:4222'],
    ['tls://a:4222', 'nats://a'],
    ['wss://a', 'wss://a:443'],
    ['nats://ann:secret@a', 'nats://a'],
    ['nats://a/path', 'nats://a/path'],
  ])('%s leads to %s', (address, known) => {
    expect(leadsTo(address, known)).toBe(true)
  })

  it.each([
    ['nats://b:4222', 'nats://a:4222'],
    ['nats://a:4223', 'nats://a:4222'],
    ['nats://a:4222', 'tls://a:4222'],
    ['ws://a', 'nats://a:80'],
    ['nats://a/other', 'nats://a/path'],
  ])('%s does not lead to %s', (address, known) => {
    expect(leadsTo(address, known)).toBe(false)
  })
})
