import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@/test/utils'
import { getServerInfo, type ServerInfoResponse } from '@/api/stats'
import ServerInfo from './ServerInfo'

vi.mock('@/api/stats', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/stats')>()),
  getServerInfo: vi.fn(() => new Promise(() => {})),
}))

vi.mock('@/contexts/connection', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/contexts/connection')>()),
  useConnectionHealth: () => ({ status: 'connected', rtt: undefined }),
}))

describe('ServerInfo while loading', () => {
  it('can already be closed', () => {
    render(<ServerInfo connectionId="conn-1" onClose={vi.fn()} />)

    expect(screen.getByRole('button', { name: 'Close server info' })).toBeInTheDocument()
  })
})

describe('ServerInfo without a JetStream account', () => {
  const info = { server_id: 'S', server_name: 's', version: '2.15.3', connect_urls: [], jetstream: false } as unknown as ServerInfoResponse

  it.each([
    ['no permission to publish to "$JS.API.INFO"', 'unknown', /cannot read the JetStream account: no permission to publish/],
    [undefined, 'disabled', /Not enabled for this account/],
  ])('tells a refused question (%s) from a server without it', async (jetstream_error, badge, text) => {
    vi.mocked(getServerInfo).mockResolvedValue({ ...info, jetstream_error })
    render(<ServerInfo connectionId="conn-1" onClose={vi.fn()} />)

    expect(await screen.findByText(badge)).toBeInTheDocument()
    expect(screen.getByText(text)).toBeInTheDocument()
  })
})
