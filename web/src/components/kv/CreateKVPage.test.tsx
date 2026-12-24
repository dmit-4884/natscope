import { describe, expect, it, vi } from 'vitest'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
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

const open = () =>
  render(
    <MemoryRouter initialEntries={['/c/conn-1/kv/new']}>
      <Routes>
        <Route path="/c/:connectionId/kv/new" element={<CreateKVPage />} />
        <Route path="/c/:connectionId/kv/:bucketName" element={<Opened />} />
      </Routes>
    </MemoryRouter>,
  )

function Opened() {
  return <p>opened {useLocation().pathname}</p>
}

const reason = () => screen.queryByTestId('create-blocked-reason')?.textContent
const name = () => screen.getByLabelText('Bucket Name')
const button = () => screen.getByRole('button', { name: 'Create KV Store' })

describe('CreateKVPage', () => {
  it('asks for a name and a right marker TTL before it creates the bucket', async () => {
    create.mockResolvedValue({ bucket: 'CONFIG' })
    open()
    expect(reason()).toBe('Enter a bucket name.')

    fireEvent.change(name(), { target: { value: 'CONFIG' } })
    fireEvent.click(screen.getByRole('button', { name: /Limits/ }))
    fireEvent.change(screen.getByLabelText('Key TTL marker'), { target: { value: '5' } })
    expect(reason()).toBe('Fix the value of Key TTL marker first.')
    expect(button()).toBeDisabled()

    fireEvent.change(screen.getByLabelText('Key TTL marker'), { target: { value: '1s' } })
    fireEvent.click(button())
    await waitFor(() => expect(create).toHaveBeenCalledWith(expect.objectContaining({ bucket: 'CONFIG', limit_marker_ttl: 1_000_000_000 })))
  })

  it.each(['a b', 'a.b', 'корзина', 'a*', 'a/b'])('says at the field that %s is no name', (text) => {
    open()
    fireEvent.change(name(), { target: { value: text } })
    expect(name()).toHaveAccessibleDescription('Use letters without accents, digits, - and _ only.')
    expect(button()).toBeDisabled()
  })

  it('drops the spaces around a name and opens the bucket under the name it got', async () => {
    create.mockImplementation(async ({ bucket }: { bucket: string }) => ({ bucket }))
    open()
    fireEvent.change(name(), { target: { value: '  a2  ' } })
    fireEvent.click(button())
    expect(await screen.findByText('opened /c/conn-1/kv/a2')).toBeInTheDocument()
  })

  it('takes no limit below 1 but -1', () => {
    open()
    fireEvent.change(name(), { target: { value: 'CONFIG' } })
    fireEvent.click(screen.getByRole('button', { name: /Limits/ }))
    fireEvent.change(screen.getByLabelText('Max Value Size'), { target: { value: '-5' } })
    expect(button()).toBeDisabled()
    fireEvent.change(screen.getByLabelText('Max Value Size'), { target: { value: '-1' } })
    expect(button()).toBeEnabled()
  })
})
