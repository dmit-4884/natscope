import { describe, it, expect, vi, beforeEach } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { render, screen, fireEvent, waitFor } from '@/test/utils'
import * as protoSourcesApi from '@/api/protoSources'
import ProtoSourceEditPage from './ProtoSourceEditPage'

vi.mock('@/api/protoSources', async (importOriginal) => ({
  ...(await importOriginal<typeof protoSourcesApi>()),
  validateLocalPath: vi.fn(),
  validateRepository: vi.fn(),
  createProtoSource: vi.fn(),
  updateProtoSource: vi.fn(),
  getProtoSource: vi.fn(),
  refreshSource: vi.fn(),
}))

const api = vi.mocked(protoSourcesApi)

function renderPage() {
  render(
    <MemoryRouter>
      <ProtoSourceEditPage mode="create" />
    </MemoryRouter>,
  )
}

describe('ProtoSourceEditPage — validate before save', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('blocks Save and surfaces the error for a local path that does not validate', async () => {
    api.validateLocalPath.mockResolvedValue({
      valid: false,
      protoFileCount: 0,
      error: 'no .proto files found at this path',
    })

    renderPage()

    fireEvent.click(screen.getByRole('button', { name: /Local Directory/i }))
    fireEvent.change(screen.getByLabelText('Name *'), { target: { value: 'qa-165' } })
    fireEvent.change(screen.getByLabelText('Directory Path *'), {
      target: { value: '/nonexistent/qa-165' },
    })

    fireEvent.click(screen.getByRole('button', { name: 'Add Source' }))

    await waitFor(() => expect(api.validateLocalPath).toHaveBeenCalledWith('/nonexistent/qa-165'))
    await waitFor(() =>
      expect(screen.getByText('no .proto files found at this path')).toBeInTheDocument(),
    )
    expect(screen.getByLabelText('Directory Path *')).toHaveFocus()
    expect(api.createProtoSource).not.toHaveBeenCalled()
  })

  it('saves once the local path validates successfully', async () => {
    api.validateLocalPath.mockResolvedValue({ valid: true, protoFileCount: 2 })
    api.createProtoSource.mockResolvedValue({
      source: {
        id: 'src-1',
        name: 'qa-165-ok',
        sourceType: 'local',
        repository: '',
        localPath: '/tmp/ok',
        watcherEnabled: true,
        enabled: true,
        created_at: 0,
      },
    })

    renderPage()

    fireEvent.click(screen.getByRole('button', { name: /Local Directory/i }))
    fireEvent.change(screen.getByLabelText('Name *'), { target: { value: 'qa-165-ok' } })
    fireEvent.change(screen.getByLabelText('Directory Path *'), { target: { value: '/tmp/ok' } })

    fireEvent.click(screen.getByRole('button', { name: 'Add Source' }))

    await waitFor(() => expect(api.createProtoSource).toHaveBeenCalledTimes(1))
  })

  it('creates an upload source with its schema, or says why that does not compile', async () => {
    api.createProtoSource.mockResolvedValue({
      outcome: { valid: false, messageTypes: 0, fileDescriptors: 0, diagnostics: [
        { severity: 'error', file: 'shop/order.proto', line: 3, column: 1, message: 'syntax error: unexpected identifier' },
      ] },
    })

    renderPage()

    fireEvent.click(screen.getByRole('button', { name: /Upload/ }))
    fireEvent.change(screen.getByLabelText('Name *'), { target: { value: 'uploads' } })
    const add = screen.getByRole('button', { name: 'Add Source' })
    expect(add).toBeDisabled()
    fireEvent.change(screen.getByLabelText('Proto files or descriptor set'), {
      target: {
        files: [
          new File(['syntax = "proto3";'], 'order.proto'),
          new File(['version: v2'], 'buf.yaml'),
          new File(['# notes'], 'README.md'),
        ],
      },
    })
    expect(await screen.findByTestId('schema-upload-selected')).toHaveTextContent('1 .proto file · 1 buf config · 1 other skipped')

    fireEvent.click(add)

    const error = await screen.findByText('syntax error: unexpected identifier')
    expect(error.compareDocumentPosition(add) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(api.createProtoSource).toHaveBeenCalledWith(expect.objectContaining({
      name: 'uploads',
      sourceType: 'upload',
      upload: {
        kind: 'files',
        files: [
          { path: 'order.proto', content: 'syntax = "proto3";' },
          { path: 'buf.yaml', content: 'version: v2' },
        ],
      },
    }))
    expect(screen.getByRole('button', { name: 'Add Source' })).toBeEnabled()
  })

  it('validates a BSR module before creating the source', async () => {
    api.validateRepository.mockResolvedValue({ valid: true })
    api.createProtoSource.mockResolvedValue({
      source: {
        id: 'src-bsr',
        name: 'payments',
        sourceType: 'bsr',
        repository: 'buf.build/acme/payments',
        watcherEnabled: false,
        enabled: true,
        created_at: 0,
      },
    })

    renderPage()

    fireEvent.click(screen.getByRole('button', { name: /Buf Schema Registry/ }))
    fireEvent.change(screen.getByLabelText('Name *'), { target: { value: 'payments' } })
    fireEvent.change(screen.getByLabelText('Module *'), { target: { value: 'buf.build/acme/payments' } })
    fireEvent.change(screen.getByLabelText(/Access Token/), { target: { value: 'bsr-token' } })
    expect(screen.queryByText('Advanced (optional)')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Add Source' }))

    await waitFor(() => expect(api.createProtoSource).toHaveBeenCalledTimes(1))
    expect(api.validateRepository).toHaveBeenCalledWith({
      repository: 'buf.build/acme/payments', token: 'bsr-token', sourceType: 'bsr', sourceId: undefined,
    })
    expect(api.createProtoSource).toHaveBeenCalledWith(
      expect.objectContaining({ sourceType: 'bsr', repository: 'buf.build/acme/payments', token: 'bsr-token' }),
    )
  })

  it('blocks Save for a git repository the server cannot reach', async () => {
    api.validateRepository.mockResolvedValue({
      valid: false,
      error: 'unsupported repository URL scheme: file',
    })

    renderPage()

    fireEvent.change(screen.getByLabelText('Name *'), { target: { value: 'qa-165-git' } })
    fireEvent.change(screen.getByLabelText('Repository URL *'), {
      target: { value: 'file:///tmp/repo' },
    })

    fireEvent.click(screen.getByRole('button', { name: 'Add Source' }))

    await waitFor(() =>
      expect(api.validateRepository).toHaveBeenCalledWith({ repository: 'file:///tmp/repo', token: undefined, sourceType: 'git', sourceId: undefined }),
    )
    await waitFor(() =>
      expect(screen.getByText('unsupported repository URL scheme: file')).toBeInTheDocument(),
    )
    expect(api.createProtoSource).not.toHaveBeenCalled()
  })
})

describe('ProtoSourceEditPage after the first save', () => {
  it('keeps the type of a source it has created', async () => {
    api.validateLocalPath.mockResolvedValue({ valid: true, protoFileCount: 2 })
    const local = {
      id: 'src-1', name: 'kind', sourceType: 'local' as const, repository: '', localPath: '/tmp/ok', watcherEnabled: true, enabled: true, created_at: 0,
    }
    api.createProtoSource.mockResolvedValue({ source: local })
    api.updateProtoSource.mockResolvedValue(local)
    api.refreshSource.mockResolvedValue({ source: local, outcome: { valid: true, messageTypes: 3, fileDescriptors: 1, diagnostics: [] } })
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: /Local Directory/i }))
    fireEvent.change(screen.getByLabelText('Name *'), { target: { value: 'kind' } })
    fireEvent.change(screen.getByLabelText('Directory Path *'), { target: { value: '/tmp/ok' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save & Compile' }))

    expect(await screen.findByText(/3 message types/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Git Repository/ })).not.toBeInTheDocument()
    expect(screen.getByText('LOCAL')).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('Name *'), { target: { value: 'renamed' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }))
    await waitFor(() => expect(api.updateProtoSource).toHaveBeenCalledWith('src-1', expect.objectContaining({ name: 'renamed' })))
  })
})

describe('ProtoSourceEditPage and the stored token', () => {
  const stored = {
    id: 'src-1', name: 'shop', sourceType: 'git' as const, repository: 'https://git.example.com/shop.git', hasToken: true, watcherEnabled: false, enabled: true, created_at: 0,
  }

  async function openStored(over: Partial<protoSourcesApi.ProtoSource> = {}) {
    vi.clearAllMocks()
    api.validateRepository.mockResolvedValue({ valid: true })
    api.getProtoSource.mockResolvedValue({ ...stored, ...over })
    api.updateProtoSource.mockResolvedValue({ ...stored, ...over })
    render(
      <MemoryRouter initialEntries={['/settings/proto/src-1/edit']}>
        <Routes>
          <Route path="/settings/proto/:id/edit" element={<ProtoSourceEditPage mode="edit" />} />
          <Route path="/settings/proto" element={<p>sources</p>} />
        </Routes>
      </MemoryRouter>,
    )
    await screen.findByDisplayValue('shop')
  }
  const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }))

  it('says that it stays behind when the repository moves to another server', async () => {
    await openStored()
    const url = screen.getByLabelText('Repository URL *')
    fireEvent.change(url, { target: { value: 'https://git.example.com/other.git' } })
    expect(screen.queryByTestId('token-moved')).not.toBeInTheDocument()
    fireEvent.change(url, { target: { value: 'https://evil.example/shop.git' } })
    expect(screen.getByTestId('token-moved')).toHaveTextContent('belongs to git.example.com')

    save()
    await waitFor(() => expect(api.updateProtoSource).toHaveBeenCalled())
    expect(api.validateRepository).toHaveBeenCalledWith({
      repository: 'https://evil.example/shop.git', sourceType: 'git', token: undefined, sourceId: 'src-1',
    })
  })

  it('goes when the user removes it, and can be kept after all', async () => {
    await openStored()
    fireEvent.click(screen.getByRole('button', { name: 'Remove token' }))
    fireEvent.click(screen.getByRole('button', { name: 'Keep token' }))
    fireEvent.click(screen.getByRole('button', { name: 'Remove token' }))
    save()
    await waitFor(() => expect(api.updateProtoSource).toHaveBeenCalledWith('src-1', expect.objectContaining({ token: '' })))
  })

  it('is asked for again once it is lost, and can be given up', async () => {
    await openStored({ hasToken: false, secretsMissing: true })
    expect(screen.getByTestId('token-lost')).toHaveTextContent('not in the secret vault any more')
    fireEvent.click(screen.getByRole('button', { name: 'Remove token' }))
    expect(screen.queryByTestId('token-lost')).not.toBeInTheDocument()
    save()
    await waitFor(() => expect(api.updateProtoSource).toHaveBeenCalledWith('src-1', expect.objectContaining({ token: '' })))
  })

  it('is not claimed by a source without one', async () => {
    await openStored({ hasToken: false })
    expect(screen.queryByRole('button', { name: 'Remove token' })).not.toBeInTheDocument()
    expect(screen.getByLabelText('Access Token')).toHaveAttribute('placeholder', 'Personal access token')
  })
})
