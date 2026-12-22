import { beforeEach, describe, it, expect, vi } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { fireEvent, render, screen, waitFor } from '@/test/utils'
import { toast } from '@/utils/toast'
import ObjectsTab from './ObjectsTab'

const policy = vi.hoisted(() => ({ readOnly: false }))
const fetched = vi.hoisted(() => ({ names: [] as Array<string | undefined>, objects: [] as unknown[], stored: null as unknown[] | null, failure: null as Error | null }))

vi.mock('@/utils/toast', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

vi.mock('react-router-dom', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-router-dom')>()),
  useOutletContext: () => ({ connectionId: 'conn-1', currentConnection: null }),
}))

vi.mock('@/contexts/connection', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/contexts/connection')>()),
  useConnectionPolicy: () => ({ readOnly: policy.readOnly, label: null }),
}))

const mutation = { mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false }
const bucket = { bucket: 'files', description: '', storage: 'file', replicas: 1, size: 1, sealed: false, ttl: 0 }
const object = { name: 'report.txt', nuid: 'n1', size: 1, chunks: 1, mod_time: 0, bucket: 'files', digest: '', deleted: false }

vi.mock('@/contexts/objects', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/contexts/objects')>()),
  useObjectBuckets: () => ({ data: [bucket], refetch: vi.fn() }),
  useObjects: () => ({
    data: fetched.objects,
    isLoading: false,
    error: null,
    refetch: () => Promise.resolve({ data: fetched.stored ?? fetched.objects, error: fetched.failure }),
  }),
  useObject: (_conn: string, _bucket: string, name?: string) => {
    fetched.names.push(name)
    return { data: undefined, isLoading: false }
  },
  useDeleteObjectBucket: () => mutation,
  useSealObjectBucket: () => mutation,
  useUploadObject: () => mutation,
  useDeleteObject: () => mutation,
}))

function renderTab(readOnly: boolean) {
  policy.readOnly = readOnly
  return render(tab())
}

function tab() {
  return (
    <MemoryRouter initialEntries={['/objects/files']}>
      <Routes>
        <Route path="/objects/:bucketName" element={<ObjectsTab />} />
      </Routes>
    </MemoryRouter>
  )
}

describe('ObjectsTab transfers', () => {
  beforeEach(() => {
    fetched.names = []
    fetched.stored = null
    fetched.failure = null
    fetched.objects = [{ ...object, name: 'dump.bin', size: 200 * 1024 * 1024, mod_time: 0 }]
    mutation.mutateAsync.mockReset()
  })

  it('downloads an object of any size and only skips the preview of a large one', () => {
    renderTab(false)

    fireEvent.click(screen.getByText('dump.bin'))

    const link = screen.getByRole('link', { name: /download/i })
    expect(Object.fromEntries(new URL(link.getAttribute('href')!).searchParams)).toEqual({
      connection: 'conn-1',
      bucket: 'files',
      name: 'dump.bin',
    })
    expect(link).toHaveAttribute('download', 'dump.bin')
    expect(screen.getByText(/too large to preview/i)).toBeInTheDocument()
    expect(fetched.names.filter(Boolean)).toEqual([])
  })

  it('uploads a file of any size as it is', async () => {
    renderTab(false)
    const file = new File(['x'], 'huge.bin')
    Object.defineProperty(file, 'size', { value: 300 * 1024 * 1024 })

    fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [file] } })

    await waitFor(() => expect(mutation.mutateAsync).toHaveBeenCalledWith({ file, description: undefined }))
    expect(vi.mocked(toast.error)).not.toHaveBeenCalled()
  })

  it('asks before it replaces an object, one added since the list loaded included', async () => {
    fetched.stored = [{ ...object, name: 'report.txt', size: 7, mod_time: 0 }]
    renderTab(false)
    const file = new File(['new'], 'report.txt')
    fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [file] } })

    expect(await screen.findByRole('dialog', { name: 'Replace Object' })).toHaveTextContent(/keeps no older versions/)
    expect(mutation.mutateAsync).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Replace Object' }))
    await waitFor(() => expect(mutation.mutateAsync).toHaveBeenCalledWith({ file, description: undefined }))
  })

  it('uploads nothing when it cannot tell whether the object exists', async () => {
    fetched.failure = new Error('no responders')
    renderTab(false)
    fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [new File(['x'], 'new.txt')] } })

    await waitFor(() => expect(vi.mocked(toast.error)).toHaveBeenCalledWith(expect.stringMatching(/new\.txt already.*no responders/)))
    expect(mutation.mutateAsync).not.toHaveBeenCalled()
  })
})

describe('ObjectsTab objects', () => {
  beforeEach(() => {
    fetched.objects = [object]
  })

  it('lets a writable connection delete an object', () => {
    renderTab(false)
    expect(screen.getByRole('button', { name: 'Delete object report.txt' })).toBeInTheDocument()
  })

  it('offers no delete on a read-only connection', () => {
    renderTab(true)
    expect(screen.getByText('report.txt')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Delete object report.txt' })).not.toBeInTheDocument()
  })

  it('shows the new details of the open object once the list has them', () => {
    const view = renderTab(false)
    fireEvent.click(screen.getByText('report.txt'))
    expect(screen.getByText(/^1 B \| 1 chunk/)).toBeInTheDocument()

    fetched.objects = [{ ...object, size: 11 }]
    view.rerender(tab())
    expect(screen.getByText(/^11 B \| 1 chunk/)).toBeInTheDocument()
  })

  it('offers no delete in a sealed store', () => {
    bucket.sealed = true
    renderTab(false)
    fireEvent.click(screen.getByText('report.txt'))
    expect(screen.queryByRole('button', { name: /delete/i })).not.toBeInTheDocument()
    bucket.sealed = false
  })
})
