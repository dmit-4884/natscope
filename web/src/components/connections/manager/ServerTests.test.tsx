import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import type { ServerTestResult } from '@/api/connections'
import { ServerTests } from './ServerTests'

const server = (over: Partial<ServerTestResult>) =>
  ({ url: 'nats://a:4222', success: true, error: '', serverId: 'A', serverName: 'a', clusterName: '', ...over }) as ServerTestResult

const dead = server({ url: 'nats://dead:4222', success: false, error: '[unavailable] connection refused', serverId: '' })

describe('ServerTests', () => {
  it('shows what each server answered', () => {
    render(<ServerTests servers={[server({}), dead]} />)
    expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual(['nats://a:4222a', 'nats://dead:4222connection refused'])
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('warns about servers that are not one cluster', () => {
    render(<ServerTests servers={[server({}), server({ url: 'nats://b:4222', serverId: 'B' })]} />)
    expect(screen.getByRole('alert')).toHaveTextContent('not nodes of one cluster')
  })

  it('takes the nodes of a cluster for one system', () => {
    render(<ServerTests servers={[server({ clusterName: 'eu' }), server({ serverId: 'B', clusterName: 'eu' })]} />)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('leaves a single server to the test itself', () => {
    const { container } = render(<ServerTests servers={[server({})]} />)
    expect(container).toBeEmptyDOMElement()
  })
})
