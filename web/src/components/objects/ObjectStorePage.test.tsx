import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { Code, ConnectError } from '@connectrpc/connect'
import { QueryClient } from '@tanstack/react-query'
import { ErrorInfoSchema } from '@/gen/google/rpc/error_details_pb'
import { checkObject } from '@/api/objectTransfer'
import type { UploadState } from '@/contexts/objects'
import { fireEvent, render, screen, waitFor } from '@/test/utils'
import type { ObjectInfo } from '@/types/management'
import { downloadFrom } from '@/utils/download'
import { toast } from '@/utils/toast'
import ObjectStorePage from './ObjectStorePage'

const state = vi.hoisted(() => ({
  readOnly: false,
  sealed: false,
  bucketError: null as Error | null,
  objects: undefined as unknown[] | undefined,
  listError: null as Error | null,
  content: { data: undefined as string | undefined, error: null as Error | null, refetch: () => undefined },
  read: [] as Array<string | undefined>,
  upload: null as unknown,
  start: vi.fn(),
  replace: vi.fn(),
  cancel: vi.fn(),
}))

vi.mock('@/utils/toast', () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() } }))
vi.mock('@/utils/download', () => ({ downloadFrom: vi.fn() }))
vi.mock('@/api/objectTransfer', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/objectTransfer')>()),
  checkObject: vi.fn(),
}))
vi.mock('react-router-dom', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-router-dom')>()),
  useOutletContext: () => ({ connectionId: 'conn-1', currentConnection: null }),
}))
vi.mock('@/contexts/connection', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/contexts/connection')>()),
  useConnectionPolicy: () => ({ readOnly: state.readOnly, label: null }),
}))
vi.mock('@/contexts/objects', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/contexts/objects')>()),
  useObjectBucket: () => ({
    data: state.bucketError ? undefined : { bucket: 'files', storage: 'file', num_replicas: 1, size: 1, sealed: state.sealed },
    error: state.bucketError,
    isLoading: false,
  }),
  useObjects: () => ({ data: state.objects, error: state.listError, refetch: vi.fn() }),
  useObjectContent: (_conn: string, _bucket: string, object: ObjectInfo | null) => {
    state.read.push(object?.name)
    return state.content
  },
  useObjectUpload: () => ({ upload: state.upload, start: state.start, replace: state.replace, cancel: state.cancel }),
}))

const object = { name: 'report.txt', nuid: 'n1', size: 1, chunks: 1, mod_time: 0, digest: 'SHA-256=x' }
const upload = (more: Partial<UploadState>) => ({ connectionId: 'conn-1', bucket: 'files', file: new File(['new'], 'report.txt'), ...more })

const page = (query = '') => (
  <MemoryRouter initialEntries={[`/c/conn-1/objects/files${query}`]}>
    <Routes>
      <Route path="/c/:connectionId/objects/:bucketName" element={<ObjectStorePage />} />
    </Routes>
  </MemoryRouter>
)

describe('ObjectStorePage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    Object.assign(state, {
      readOnly: false,
      sealed: false,
      bucketError: null,
      objects: [object],
      listError: null,
      content: { data: btoa('hello'), error: null, refetch: vi.fn() },
      read: [],
      upload: null,
    })
  })

  it('opens the object and the search its address names', () => {
    state.objects = [object, { ...object, name: 'other', nuid: 'n2' }]
    render(page('?object=report.txt&q=rep'))
    expect(screen.getByText('hello')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^report\.txt/ })).toHaveAttribute('aria-current', 'true')
    expect(screen.queryByRole('button', { name: /^other/ })).not.toBeInTheDocument()
  })

  it.each([
    [100_000, true],
    [100_001, false],
  ])('previews a text of %i bytes: %s', (size, isShown) => {
    state.objects = [{ ...object, size }]
    render(page('?object=report.txt'))
    expect(screen.queryByText('hello') !== null).toBe(isShown)
    expect(screen.queryByText(/Too large to preview/) !== null).toBe(!isShown)
    expect(state.read.includes('report.txt')).toBe(isShown)
  })

  it('tells content it could not read from binary content', () => {
    const refetch = vi.fn()
    state.content = { data: undefined, error: new Error('the object is damaged'), refetch }
    const view = render(page('?object=report.txt'))
    expect(screen.getByRole('alert')).toHaveTextContent(/Could not read the content.*the object is damaged/)
    expect(screen.queryByText(/Binary content/)).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(refetch).toHaveBeenCalled()
    view.unmount()

    state.content = { data: btoa('\xff\xfe'), error: null, refetch }
    render(page('?object=report.txt'))
    expect(screen.getByText(/Binary content/)).toBeInTheDocument()
  })

  it.each([
    ['ready', null],
    ['gone', /report\.txt is no longer in the store/],
    ['replaced', /was replaced after you opened it/],
  ] as const)('looks at the object before the browser downloads it: %s', async (answer, text) => {
    vi.mocked(checkObject).mockResolvedValue(answer)
    const reread = vi.spyOn(QueryClient.prototype, 'invalidateQueries')
    render(page('?object=report.txt'))
    fireEvent.click(screen.getByRole('link', { name: 'Download' }))
    if (text) {
      await waitFor(() => expect([...vi.mocked(toast.error).mock.calls, ...vi.mocked(toast.warning).mock.calls].flat().join()).toMatch(text))
      expect(downloadFrom).not.toHaveBeenCalled()
      // The count in the header follows along with the list.
      expect(reread.mock.calls.map(([filters]) => filters?.queryKey?.[3])).toEqual(expect.arrayContaining(['list', 'bucket', 'buckets']))
    } else {
      await waitFor(() => expect(downloadFrom).toHaveBeenCalledWith(expect.stringContaining('name=report.txt'), 'report.txt'))
    }
    expect(checkObject).toHaveBeenCalledWith({ connectionId: 'conn-1', bucket: 'files', name: 'report.txt' }, 'n1')
  })

  it('says that an object of an old link is not there', () => {
    render(page('?object=gone.txt'))
    expect(screen.getByText('There is no object "gone.txt"')).toBeInTheDocument()
  })

  it('starts the upload of a picked file with the typed description, which stays until the file is stored', async () => {
    state.start.mockResolvedValue(false)
    render(page())
    fireEvent.change(screen.getByLabelText('Description (optional)'), { target: { value: 'nightly' } })
    const file = new File(['x'], 'huge.bin')
    fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [file] } })
    await waitFor(() => expect(state.start).toHaveBeenCalledWith({ connectionId: 'conn-1', bucket: 'files', file, description: 'nightly' }))
    expect(screen.getByLabelText('Description (optional)')).toHaveValue('nightly')
  })

  it('shows an upload that runs, wherever it goes, and lets the user cancel it', () => {
    state.upload = upload({ phase: 'running', sent: 1, isStoring: false })
    const view = render(page())
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '33')
    expect(screen.getByRole('button', { name: 'Uploading…' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Upload file' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(state.cancel).toHaveBeenCalled()
    view.unmount()

    state.upload = upload({ bucket: 'backups', phase: 'running', sent: 3, isStoring: true })
    render(page())
    expect(screen.getByRole('link', { name: 'backups' })).toHaveAttribute('href', '/c/conn-1/objects/backups')
    expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument()
  })

  it('asks before a version goes, and names the one that came meanwhile', () => {
    state.upload = upload({ phase: 'question', current: { ...object, size: 21 }, isNews: true })
    render(page())
    expect(screen.getByRole('dialog', { name: 'Replace Object' })).toHaveTextContent(
      /Nothing was uploaded: somebody stored another version.*21 B.*keeps no older versions.*description and headers stay/,
    )
    state.replace.mockResolvedValue(true)
    fireEvent.click(screen.getByRole('button', { name: 'Replace Object' }))
    expect(state.replace).toHaveBeenCalled()
  })

  it('offers no change where nothing can be changed', () => {
    state.readOnly = true
    const view = render(page('?object=report.txt'))
    expect(screen.queryByRole('button', { name: /delete|upload/i })).not.toBeInTheDocument()
    view.unmount()
    Object.assign(state, { readOnly: false, sealed: true })
    render(page('?object=report.txt'))
    expect(screen.queryByRole('button', { name: /delete object|upload/i })).not.toBeInTheDocument()
  })

  it('offers nothing to do with a store that is not there', () => {
    state.bucketError = new ConnectError('gone', Code.NotFound, undefined, [{ desc: ErrorInfoSchema, value: { reason: 'NATS_BUCKET_NOT_FOUND' } }])
    render(page())
    expect(screen.getByText('Object store "files" not found')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Back to object stores' })).toHaveAttribute('href', '/c/conn-1/objects')
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })
})
