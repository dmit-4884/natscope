import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { Code, ConnectError } from '@connectrpc/connect'
import { ErrorInfoSchema } from '@/gen/google/rpc/error_details_pb'
import { fireEvent, render, screen, waitFor } from '@/test/utils'
import type { KVBucketInfo } from '@/types/management'
import EditKVPage from './EditKVPage'

const state = vi.hoisted(() => ({
  bucket: null as KVBucketInfo | null,
  update: vi.fn(),
}))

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
  useKVBucket: () => ({ data: state.bucket ?? undefined, isLoading: false, error: state.bucket ? null : notFound() }),
  useUpdateKVBucket: () => ({ mutateAsync: state.update, isPending: false }),
}))

const notFound = () => new ConnectError('gone', Code.NotFound, undefined, [{ desc: ErrorInfoSchema, value: { reason: 'NATS_BUCKET_NOT_FOUND' } }])

const baseBucket: KVBucketInfo = {
  bucket: 'CONFIG',
  values: 3,
  bytes: 120,
  history: 1,
  storage: 'file',
  num_replicas: 1,
  max_value_size: -1,
  max_bytes: -1,
  raw_json: 'raw 1',
}

function renderPage() {
  render(
    <MemoryRouter initialEntries={['/c/conn-1/kv/CONFIG/edit']}>
      <Routes>
        <Route path="/c/:connectionId/kv/:bucketName/edit" element={<EditKVPage />} />
        <Route path="/c/:connectionId/kv/:bucketName" element={<p>bucket page</p>} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('EditKVPage', () => {
  beforeEach(() => {
    state.bucket = { ...baseBucket }
    state.update = vi.fn().mockResolvedValue(baseBucket)
  })

  it('fills the form from the bucket and keeps the name fixed', () => {
    state.bucket = { ...baseBucket, history: 3, description: 'flags' }

    renderPage()

    expect(screen.getByLabelText('Bucket Name')).toHaveAttribute('readonly')
    expect(screen.getByLabelText(/history/i)).toHaveValue('3')
    expect(screen.getByLabelText(/description/i)).toHaveValue('flags')
  })

  it('shows the changes, then saves only them and returns to the bucket', async () => {
    renderPage()

    fireEvent.change(screen.getByLabelText(/history/i), { target: { value: '5' } })
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }))
    fireEvent.click(await screen.findByRole('button', { name: /confirm changes/i }))

    await waitFor(() => expect(state.update).toHaveBeenCalledTimes(1))
    expect(state.update).toHaveBeenCalledWith({ bucket: 'CONFIG', changes: { history: 5 }, expectedInfo: 'raw 1' })
    expect(await screen.findByText('bucket page')).toBeInTheDocument()
  })

  it('keeps the edit next to the new values when somebody changed the bucket meanwhile', async () => {
    state.update.mockImplementationOnce(async () => {
      state.bucket = { ...baseBucket, ttl: 60_000_000_000, history: 9, raw_json: 'raw 2' }
      throw new ConnectError('changed', Code.Aborted, undefined, [
        { desc: ErrorInfoSchema, value: { reason: 'CONFIG_CHANGED', metadata: { fields: 'max_age,max_msgs_per_subject' } } },
      ])
    })
    renderPage()
    fireEvent.change(screen.getByLabelText(/description/i), { target: { value: 'mine' } })
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }))
    fireEvent.click(await screen.findByRole('button', { name: /confirm changes/i }))

    expect(await screen.findByTestId('edit-notice')).toHaveTextContent('changed outside this form: History (revisions per key), TTL')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByLabelText(/history/i)).toHaveValue('9')
    expect(screen.getByLabelText(/description/i)).toHaveValue('mine')

    fireEvent.click(screen.getByRole('button', { name: /save changes/i }))
    fireEvent.click(await screen.findByRole('button', { name: /confirm changes/i }))
    await waitFor(() => expect(state.update).toHaveBeenLastCalledWith({ bucket: 'CONFIG', changes: { description: 'mine' }, expectedInfo: 'raw 2' }))
  })

  it('does not let a per-key TTL be turned off once the bucket allows it', () => {
    state.bucket = { ...baseBucket, limit_marker_ttl: 5_000_000_000 }

    renderPage()
    fireEvent.change(screen.getByLabelText(/key ttl marker/i), { target: { value: '0' } })

    expect(screen.getByText(/can't be turned off once the bucket allows it/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /save changes/i })).toBeDisabled()
  })

  it('says when the bucket does not exist', () => {
    state.bucket = null

    renderPage()

    expect(screen.getByText('KV bucket "CONFIG" not found')).toBeInTheDocument()
  })
})
