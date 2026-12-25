import { describe, expect, it } from 'vitest'
import { leadsTo, readServerAddress } from './serverAddress'

describe('readServerAddress', () => {
  it.each([
    ['nats://localhost:4222', 'nats', 'localhost', 4222],
    ['nats://user:pass@localhost:4222', 'nats', 'localhost', 4222],
    ['tls://secure.nats.io:4443', 'tls', 'secure.nats.io', 4443],
    ['ws://ws.nats.io:8080', 'ws', 'ws.nats.io', 8080],
    ['wss://secure-ws.nats.io:443', 'wss', 'secure-ws.nats.io', 443],
    ['nats://localhost', 'nats', 'localhost', 4222],
    ['127.0.0.1:4222', 'nats', '127.0.0.1', 4222],
    ['nats.local', 'nats', 'nats.local', 4222],
    ['nats://[::1]:4223', 'nats', '[::1]', 4223],
    ['tls://user:pass@[fe80::1]:4443', 'tls', '[fe80::1]', 4443],
    ['wss://host/nats', 'wss', 'host', 443],
    ['ws://user:pass@host:8080/nats?to=a', 'ws', 'host', 8080],
    ['wss://h/a%40b', 'wss', 'h', 443],
  ])('reads %s as the server does', (url, protocol, host, port) => {
    expect(readServerAddress(url)).toMatchObject({ url, protocol, host, port })
  })

  it('trims whitespace', () => {
    expect(readServerAddress('  nats://localhost:4222  ')).toMatchObject({ url: 'nats://localhost:4222', host: 'localhost' })
  })

  it.each(['', '   '])('asks for an address instead of "%s"', (text) => {
    expect(readServerAddress(text)).toEqual({ error: 'URL cannot be empty' })
  })

  it.each(['http://localhost:4222', 'not a url', 'host/nats', 'nats://user:pa/ss@host', 'nats://user:pa', 'wss:///nats'])('rejects %s', (text) => {
    expect(readServerAddress(text)).toEqual({ error: 'Enter a server as nats://host:port, host:port or nats://[::1]:4222' })
  })

  it.each(['wss://ann:12/SECRET@h/nats', 'ws://ann:12#SECRET@h', 'nats://ann:12?SECRET@h', 'wss://h/a@b'])('says how to write the @ of %s', (text) => {
    expect(readServerAddress(text)).toEqual({ error: expect.stringContaining('%40') })
  })

  it.each(['nats://host:0', 'nats://host:99999'])('rejects the port of %s', (text) => {
    expect(readServerAddress(text)).toEqual({ error: 'A port is a number from 1 to 65535' })
  })
})

describe('leadsTo', () => {
  it.each([
    ['nats://a:4222', 'nats://a:4222'],
    ['A', 'nats://a:4222'],
    ['tls://a:4222', 'nats://a'],
    ['wss://a', 'wss://a:443'],
    ['nats://ann:secret@a', 'nats://a'],
    ['nats://a b', 'nats://a b'],
    ['wss://a/nats/', 'wss://a:443/nats'],
    ['wss://a/nats/?to=a', 'wss://a/nats?to=a'],
  ])('%s leads to %s', (address, known) => {
    expect(leadsTo(address, known)).toBe(true)
  })

  it.each([
    ['nats://b:4222', 'nats://a:4222'],
    ['nats://a:4223', 'nats://a:4222'],
    ['nats://a:4222', 'tls://a:4222'],
    ['ws://a', 'nats://a:80'],
    ['wss://a/other', 'wss://a/nats'],
    ['wss://a/nats?to=b', 'wss://a/nats?to=a'],
  ])('%s does not lead to %s', (address, known) => {
    expect(leadsTo(address, known)).toBe(false)
  })
})
