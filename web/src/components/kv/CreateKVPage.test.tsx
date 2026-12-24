import { describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { fireEvent, render, screen, waitFor } from '@/test/utils'
import CreateKVPage from './CreateKVPage'

const create = vi.hoisted(() => vi.fn())

vi.mock('react-router-dom', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-router-dom')>()),
  useOutletContext: () => ({ connectionId: 'conn-1', currentConnection: null }),
}))

vi.mock('@/contexts/connection', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/contexts/connection')>()),
  useServerCapabilities: () => ({ isSupported: () => true, unsupportedReason: () => undefined }),
}))

vi.mock('@/contexts/kv', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/contexts/kv')>()),
  useCreateKVBucket: () => ({ mutateAsync: create, isPending: false }),
}))

describe('CreateKVPage', () => {
  it('asks for a name and a right marker TTL before it creates the bucket', async () => {
    create.mockResolvedValue({ bucket: 'CONFIG' })
    render(
      <MemoryRouter>
        <CreateKVPage />
      </MemoryRouter>,
    )
    const button = screen.getByRole('button', { name: 'Create KV Store' })
    const reason = () => screen.queryByTestId('create-blocked-reason')?.textContent
    expect(reason()).toBe('Enter a bucket name.')

    fireEvent.change(screen.getByPlaceholderText('my-kv-bucket'), { target: { value: 'CONFIG' } })
    fireEvent.click(screen.getByRole('button', { name: /Limits/ }))
    fireEvent.change(screen.getByLabelText(/Key TTL marker/), { target: { value: '5' } })
    expect(reason()).toBe('Fix the value of Key TTL marker first.')
    expect(button).toBeDisabled()

    fireEvent.change(screen.getByLabelText(/Key TTL marker/), { target: { value: '1s' } })
    fireEvent.click(button)
    await waitFor(() => expect(create).toHaveBeenCalledWith(expect.objectContaining({ bucket: 'CONFIG', limit_marker_ttl: 1_000_000_000 })))
  })
})
