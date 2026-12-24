import { create } from '@bufbuild/protobuf'
import { Code, ConnectError } from '@connectrpc/connect'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen } from '@/test/utils'
import { ErrorInfoSchema } from '@/gen/google/rpc/error_details_pb'
import { ConnectionProblem } from './ConnectionProblem'

const api = vi.hoisted(() => ({ getHealth: vi.fn() }))
vi.mock('@/api/stats', async (original) => ({ ...(await original<object>()), getHealth: api.getHealth }))

const refusal = (code: Code, reason: string) =>
  new ConnectError('refused', code, { 'grpc-status': String(code) }, [{ desc: ErrorInfoSchema, value: create(ErrorInfoSchema, { reason }) }])

describe('ConnectionProblem', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  const show = async () => {
    render(
      <MemoryRouter>
        <ConnectionProblem connectionId="dev" />
      </MemoryRouter>,
    )
    // The answer first, then the second the strip waits before it shows up.
    await act(() => vi.advanceTimersByTimeAsync(100))
    await act(() => vi.advanceTimersByTimeAsync(1_500))
    return screen.getByTestId('connection-problem')
  }

  it('promises to go on by itself while the server is away', async () => {
    api.getHealth.mockResolvedValue({ status: 'reconnecting' })
    expect(await show()).toHaveTextContent('The page goes on by itself once this is over.')
  })

  it('sends the user to the settings when only a new password helps', async () => {
    api.getHealth.mockRejectedValue(refusal(Code.Unauthenticated, 'NATS_AUTHORIZATION_VIOLATION'))
    const problem = await show()
    expect(problem).toHaveTextContent('NATS rejected the connection credentials.')
    expect(problem).not.toHaveTextContent('by itself')
    expect(screen.getByRole('link', { name: 'Edit connection' })).toHaveAttribute('href', '/c/dev/settings/connections/dev/edit')
  })
})
