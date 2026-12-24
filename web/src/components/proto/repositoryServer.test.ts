import { describe, expect, it } from 'vitest'
import { repositoryHost, repositoryServer } from './repositoryServer'

describe('repositoryServer', () => {
  it.each([
    ['git', 'https://ann@Host/a.git', 'https://host:443'],
    ['git', 'http://127.0.0.1:44188/a.git', 'http://127.0.0.1:44188'],
    ['git', 'git@host:team/a.git', 'ssh://host:22'],
    ['git', 'ssh://git@host:2222/a.git', 'ssh://host:2222'],
    ['bsr', 'buf.build/acme/a', 'https://buf.build:443'],
    ['bsr', 'http://localhost:8080/acme/a', 'http://localhost:8080'],
    ['git', 'nonsense', null],
    ['git', '', null],
  ] as const)('reads the server of the %s source %s', (type, repository, server) => {
    expect(repositoryServer(type, repository)).toBe(server)
  })

  it('names the host in short', () => {
    expect(repositoryHost('git', 'https://host/a.git')).toBe('host')
    expect(repositoryHost('git', 'http://127.0.0.1:44188/a.git')).toBe('127.0.0.1:44188')
  })
})
