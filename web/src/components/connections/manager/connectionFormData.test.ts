import { describe, expect, it } from 'vitest'
import type { SavedConnection } from '@/api/connections'
import { blankConnection, connectionErrors, copyName, lacksCredentials, serverName, withServers } from './connectionFormData'

describe('serverName', () => {
  it.each([
    [['127.0.0.1:4222'], '127.0.0.1:4222'],
    [['', ' nats://a:4222 ', 'b:4222'], 'nats://a:4222'],
    [['a:4222, b:4222'], 'a:4222'],
    [['nats://ann:secret@a:4222'], 'nats://a:4222'],
    [['ann:secret@a:4222'], 'a:4222'],
    [['nats://ann:sec/ret@a:4222'], 'nats://a:4222'],
    [[''], ''],
  ])('names %j', (urls, name) => {
    expect(serverName(urls)).toBe(name)
  })
})

describe('withServers', () => {
  const form = { ...blankConnection, urls: ['127.0.0.1:44199'] }

  it('takes a name made of the server along', () => {
    expect(withServers({ ...form, name: '127.0.0.1:44199' }, ['nats://127.0.0.1:44323']).name).toBe('nats://127.0.0.1:44323')
  })

  it('leaves the name the user gave', () => {
    expect(withServers({ ...form, name: 'prod' }, ['nats://127.0.0.1:44323']).name).toBe('prod')
  })
})

describe('connectionErrors', () => {
  const form = { ...blankConnection, urls: ['nats://a:4222'] }

  it.each([
    ['userpass', /user name/],
    ['token', /token/],
    ['nkey', /seed/],
    ['credentials', /\.creds/],
  ] as const)('asks for the value of the chosen method %s', (authMethod, message) => {
    expect(connectionErrors({ ...form, authMethod })?.auth).toMatch(message)
  })

  it('takes a blank secret that is stored', () => {
    const secretsSet = { ...form.secretsSet, token: true }
    expect(connectionErrors({ ...form, authMethod: 'token', secretsSet })).toBeNull()
  })

  it('finds nothing wrong with a server alone', () => {
    expect(connectionErrors(form)).toBeNull()
    expect(connectionErrors(blankConnection)?.urls).toEqual(['Add at least one server URL'])
  })
})

describe('copyName', () => {
  it('takes the next free number', () => {
    expect(copyName('prod', ['prod'])).toBe('prod (copy)')
    expect(copyName('prod', ['prod', 'prod (copy)', 'prod (copy 2)'])).toBe('prod (copy 3)')
  })

  it('cuts a long name to what the server takes, by characters', () => {
    const name = '🚀'.repeat(256)
    const copy = copyName(name, [name])
    expect([...copy]).toHaveLength(256)
    expect(copy).toMatch(/^🚀+ \(copy\)$/u)
    expect([...copyName(name, [copy])]).toHaveLength(256)
  })
})

describe('lacksCredentials', () => {
  const connection = (auth?: Partial<SavedConnection['auth']>, secretsMissing = false) =>
    ({ auth: auth && { hasPassword: false, hasToken: false, hasNkeySeed: false, hasCredentials: false, hasJwt: false, ...auth }, secretsMissing }) as SavedConnection

  it('tells an imported login from a complete one', () => {
    expect(lacksCredentials(connection({ method: 'userpass', username: 'ann' }))).toBe(true)
    expect(lacksCredentials(connection({ method: 'userpass', username: 'ann', hasPassword: true }))).toBe(false)
    expect(lacksCredentials(connection({ method: 'nkey', hasPassword: true }))).toBe(true)
    expect(lacksCredentials(connection({ method: 'credentials', hasNkeySeed: true, hasJwt: true }))).toBe(false)
    expect(lacksCredentials(connection())).toBe(false)
  })

  it('leaves lost credentials to their own message', () => {
    expect(lacksCredentials(connection({ method: 'token' }, true))).toBe(false)
  })
})
