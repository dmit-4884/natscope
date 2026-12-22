import { describe, it, expect, vi, beforeEach } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, fireEvent, waitFor } from '@/test/utils'
import * as workspaceApi from '@/api/workspace'
import { toast } from '@/utils/toast'
import WorkspacePage from './WorkspacePage'

vi.mock('@/utils/toast', () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}))

vi.mock('@/api/workspace', () => ({
  listSections: vi.fn(),
  exportWorkspace: vi.fn(),
  validateWorkspace: vi.fn(),
  importWorkspace: vi.fn(),
}))

const api = vi.mocked(workspaceApi)

// A report where REPLACE would delete existing items (connections), MERGE not.
function reportFor(strategy: workspaceApi.WorkspaceStrategy): workspaceApi.SectionReport[] {
  return [
    {
      key: 'connections',
      created: 1,
      updated: 0,
      deleted: strategy === 'replace' ? 2 : 0,
      conflicts: [],
      warnings: [],
      unknown: false,
    },
  ]
}

function uploadFile() {
  const input = screen.getByTestId('workspace-file-input') as HTMLInputElement
  const file = new File([new Uint8Array([123, 125])], 'ws.json', { type: 'application/json' })
  // jsdom's File.arrayBuffer can be flaky; stub it deterministically.
  Object.defineProperty(file, 'arrayBuffer', {
    value: () => Promise.resolve(new Uint8Array([123, 125]).buffer),
  })
  fireEvent.change(input, { target: { files: [file] } })
}

describe('WorkspacePage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    api.listSections.mockResolvedValue([{ key: 'connections', title: 'Connections (no credentials)', count: 3 }])
    api.validateWorkspace.mockImplementation((_p, _k, strat) => Promise.resolve(reportFor(strat)))
    api.importWorkspace.mockResolvedValue([
      { key: 'connections', created: 1, updated: 0, deleted: 2, warnings: [] },
    ])
  })

  it('loads sections via React Query (m27)', async () => {
    render(<WorkspacePage />)
    expect(await screen.findByText(/Connections \(no credentials\)/)).toBeInTheDocument()
    expect(api.listSections).toHaveBeenCalled()
  })

  it('refuses a file larger than an import reads before loading it', async () => {
    render(<WorkspacePage />)
    await screen.findByText(/Connections \(no credentials\)/)
    const file = new File([], 'huge.json')
    Object.defineProperty(file, 'size', { value: 70 * 1024 * 1024 })
    const read = vi.spyOn(file, 'arrayBuffer')

    fireEvent.change(screen.getByTestId('workspace-file-input'), { target: { files: [file] } })

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('huge.json takes 70 MB, and an import reads 64 MB at most'))
    expect(read).not.toHaveBeenCalled()
  })

  it('gates a destructive REPLACE import behind type-to-confirm and shows the deletion count (M13/M6)', async () => {
    render(<WorkspacePage />)
    await screen.findByText(/Connections \(no credentials\)/)

    uploadFile()
    // Dry-run renders (merge → no deletions shown).
    await screen.findByTestId('import-report-connections')
    expect(screen.queryByTestId('import-report-connections-deleted')).toBeNull()

    // Switch to REPLACE → re-validate surfaces the predicted deletions.
    fireEvent.click(screen.getByTestId('strategy-replace'))
    expect(await screen.findByTestId('import-report-connections-deleted')).toHaveTextContent('2 deleted')

    // Clicking Apply opens the type-to-confirm guard, does NOT import yet.
    fireEvent.click(screen.getByTestId('workspace-import-btn'))
    expect(await screen.findByTestId('replace-confirm')).toBeInTheDocument()
    expect(api.importWorkspace).not.toHaveBeenCalled()

    // Confirm button stays disabled until the exact word is typed.
    const confirmBtn = screen.getByTestId('replace-confirm-btn') as HTMLButtonElement
    expect(confirmBtn.disabled).toBe(true)
    fireEvent.change(screen.getByTestId('replace-confirm-input'), { target: { value: 'REPLACE' } })
    expect(confirmBtn.disabled).toBe(false)

    fireEvent.click(confirmBtn)
    await waitFor(() => expect(api.importWorkspace).toHaveBeenCalledTimes(1))
    expect(api.importWorkspace).toHaveBeenCalledWith(expect.anything(), ['connections'], 'replace')
  })

  it('applies a non-destructive MERGE import directly without the confirm guard', async () => {
    render(<WorkspacePage />)
    await screen.findByText(/Connections \(no credentials\)/)

    uploadFile()
    await screen.findByTestId('import-report-connections')

    // Merge has no deletions → Apply imports immediately, no confirm panel.
    fireEvent.click(screen.getByTestId('workspace-import-btn'))
    await waitFor(() => expect(api.importWorkspace).toHaveBeenCalledTimes(1))
    expect(screen.queryByTestId('replace-confirm')).toBeNull()
    expect(api.importWorkspace).toHaveBeenCalledWith(expect.anything(), ['connections'], 'merge')
  })

  it('refreshes what the import may have changed on other pages', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } })
    client.setQueryData(['connections'], [])
    client.setQueryData(['templates'], [])
    render(<QueryClientProvider client={client}><WorkspacePage /></QueryClientProvider>)
    uploadFile()
    await screen.findByTestId('import-report-connections')
    expect(client.getQueryState(['connections'])?.isInvalidated).toBe(false)

    fireEvent.click(screen.getByTestId('workspace-import-btn'))

    await waitFor(() => expect(client.getQueryState(['connections'])?.isInvalidated).toBe(true))
    expect(client.getQueryState(['templates'])?.isInvalidated).toBe(true)
  })

  it('keeps Apply disabled until the report of the chosen strategy is there', async () => {
    let finish: (reports: workspaceApi.SectionReport[]) => void = () => undefined
    api.validateWorkspace.mockImplementation((_p, _k, strat) =>
      strat === 'merge' ? Promise.resolve(reportFor('merge')) : new Promise((resolve) => (finish = resolve)))
    render(<WorkspacePage />)
    uploadFile()
    await screen.findByTestId('import-report-connections')

    fireEvent.click(screen.getByTestId('strategy-replace'))
    expect(screen.getByTestId('workspace-import-btn')).toBeDisabled()
    expect(screen.queryByTestId('import-reports')).toBeNull()

    finish(reportFor('replace'))
    await screen.findByTestId('import-report-connections-deleted')
    fireEvent.click(screen.getByTestId('workspace-import-btn'))
    expect(await screen.findByTestId('replace-confirm')).toBeInTheDocument()
    expect(api.importWorkspace).not.toHaveBeenCalled()
  })

  it('closes the confirmation when the selection changes, and never imports an empty selection', async () => {
    render(<WorkspacePage />)
    uploadFile()
    await screen.findByTestId('import-report-connections')
    fireEvent.click(screen.getByTestId('strategy-replace'))
    await screen.findByTestId('import-report-connections-deleted')
    fireEvent.click(screen.getByTestId('workspace-import-btn'))
    fireEvent.change(await screen.findByTestId('replace-confirm-input'), { target: { value: 'REPLACE' } })

    fireEvent.click(screen.getByTestId('import-section-connections'))

    expect(screen.queryByTestId('replace-confirm')).toBeNull()
    expect(screen.getByTestId('workspace-import-btn')).toBeDisabled()

    fireEvent.click(screen.getByTestId('import-section-connections'))
    fireEvent.click(screen.getByTestId('workspace-import-btn'))
    expect(await screen.findByTestId('replace-confirm-input')).toHaveValue('')
    expect(api.importWorkspace).not.toHaveBeenCalled()
  })

  it('keeps the sections the user left out when the strategy changes, and selects them again for a new file', async () => {
    render(<WorkspacePage />)
    uploadFile()
    fireEvent.click(await screen.findByTestId('import-section-connections'))
    fireEvent.click(screen.getByTestId('strategy-replace'))
    expect(await screen.findByTestId('import-section-connections')).not.toBeChecked()

    uploadFile()
    await waitFor(() => expect(screen.getByTestId('import-section-connections')).toBeChecked())
  })

  it('says what is wrong with a file the server refuses', async () => {
    api.validateWorkspace.mockRejectedValue(new Error('unexpected end of JSON input'))
    render(<WorkspacePage />)
    uploadFile()
    expect(await screen.findByTestId('workspace-file-error')).toHaveTextContent('Invalid workspace file: unexpected end of JSON input')
    expect(screen.queryByTestId('workspace-import-btn')).toBeNull()
  })
})
