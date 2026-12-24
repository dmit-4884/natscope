import { Code, ConnectError } from '@connectrpc/connect'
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

const forgetMovedConnections = vi.hoisted(() => vi.fn())
vi.mock('@/contexts/connection', async (original) => ({ ...(await original<object>()), forgetMovedConnections }))

const api = vi.mocked(workspaceApi)

function report(more: Partial<workspaceApi.SectionReport> = {}): workspaceApi.SectionReport {
  return {
    key: 'connections', added: [], changed: [], unchanged: [], deleted: [],
    skipped: [], warnings: [], problems: [], unfinished: [], unknown: false, ...more,
  }
}

function previewOf(...reports: workspaceApi.SectionReport[]): workspaceApi.ImportPreview {
  return { reports, fileSections: reports.map((r) => r.key), planId: 'plan' }
}

// A preview where REPLACE would delete existing connections, MERGE not.
function previewFor(strategy: workspaceApi.WorkspaceStrategy): workspaceApi.ImportPreview {
  return previewOf(report({ added: ['fresh'], deleted: strategy === 'replace' ? ['old', 'older'] : [] }))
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
    api.validateWorkspace.mockImplementation((_p, _k, strat) => Promise.resolve(previewFor(strat)))
    api.importWorkspace.mockResolvedValue([report({ added: ['fresh'], deleted: ['old', 'older'] })])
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
    expect(await screen.findByTestId('import-report-connections-deleted')).toHaveTextContent('Deleted (2): old, older')

    // Clicking Apply opens the type-to-confirm guard, does NOT import yet.
    fireEvent.click(screen.getByTestId('workspace-import-btn'))
    expect(await screen.findByTestId('replace-confirm')).toBeInTheDocument()
    expect(screen.getByTestId('replace-confirm-names')).toHaveTextContent('Connections: old, older')
    expect(api.importWorkspace).not.toHaveBeenCalled()

    // Confirm button stays disabled until the exact word is typed.
    const confirmBtn = screen.getByTestId('replace-confirm-btn') as HTMLButtonElement
    expect(confirmBtn.disabled).toBe(true)
    fireEvent.change(screen.getByTestId('replace-confirm-input'), { target: { value: 'REPLACE' } })
    expect(confirmBtn.disabled).toBe(false)

    fireEvent.click(confirmBtn)
    await waitFor(() => expect(api.importWorkspace).toHaveBeenCalledTimes(1))
    expect(api.importWorkspace).toHaveBeenCalledWith(expect.anything(), [], 'replace', 'plan')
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
    expect(api.importWorkspace).toHaveBeenCalledWith(expect.anything(), [], 'merge', 'plan')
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
    let finish: (preview: workspaceApi.ImportPreview) => void = () => undefined
    api.validateWorkspace.mockImplementation((_p, _k, strat) =>
      strat === 'merge' ? Promise.resolve(previewFor('merge')) : new Promise((resolve) => (finish = resolve)))
    render(<WorkspacePage />)
    uploadFile()
    await screen.findByTestId('import-report-connections')

    fireEvent.click(screen.getByTestId('strategy-replace'))
    expect(screen.getByTestId('workspace-import-btn')).toBeDisabled()
    expect(screen.queryByTestId('import-reports')).toBeNull()

    finish(previewFor('replace'))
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
    await waitFor(() => expect(screen.getByTestId('workspace-import-btn')).toBeEnabled())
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
    expect(await screen.findByTestId('workspace-file-error')).toHaveTextContent('unexpected end of JSON input')
    expect(screen.queryByTestId('workspace-import-btn')).toBeNull()
  })

  it('names what happens to every entry and why some stay out', async () => {
    const names = Array.from({ length: 12 }, (_, i) => `t${i}`)
    api.validateWorkspace.mockResolvedValue(previewOf(
      report({
        changed: ['prod'], unchanged: ['local'], skipped: [{ item: 'lost.>', text: 'its proto source is not here' }],
        warnings: [{ item: 'prod', text: 'enter the credentials again' }],
      }),
      report({ key: 'templates', added: names }),
      report({ key: 'later', unknown: true }),
    ))
    render(<WorkspacePage />)
    uploadFile()

    const row = await screen.findByTestId('import-report-connections')
    expect(row).toHaveTextContent('Updated from the file (1): prod')
    expect(row).toHaveTextContent('Same already (1): local')
    expect(row).toHaveTextContent('Left out: lost.>: its proto source is not here')
    expect(row).toHaveTextContent('prod: enter the credentials again')
    const templates = screen.getByTestId('import-report-templates')
    expect(templates).toHaveTextContent('New (12): t0, t1, t2, t3, t4, t5, t6, t7, 4 more')
    fireEvent.click(screen.getByRole('button', { name: '4 more' }))
    expect(templates).toHaveTextContent('t11')
    expect(screen.getByTestId('import-report-later')).toHaveTextContent('does not know the section')
    expect(screen.getByTestId('import-section-later')).toBeDisabled()
  })

  it('previews and imports the chosen sections alone', async () => {
    api.listSections.mockResolvedValue([
      { key: 'connections', title: 'Connections', count: 3 }, { key: 'templates', title: 'Templates', count: 0 },
    ])
    const all = [report({ added: ['fresh'] }), report({ key: 'templates', problems: [{ item: 'bad', text: 'no subject' }] })]
    api.validateWorkspace.mockImplementation(async (_p, keys) => ({
      ...previewOf(...all), planId: keys.join() || 'all', reports: all.filter((r) => keys.length === 0 || keys.includes(r.key)),
    }))
    render(<WorkspacePage />)
    await screen.findByText('Templates')
    uploadFile()
    expect(await screen.findByTestId('import-report-templates')).toHaveTextContent('Cannot be imported: bad: no subject')
    expect(screen.getByTestId('workspace-import-btn')).toBeDisabled()

    fireEvent.click(screen.getByTestId('import-section-templates'))
    await waitFor(() => expect(screen.getByTestId('workspace-import-btn')).toBeEnabled())
    expect(screen.getByTestId('import-report-templates')).toHaveTextContent('Not imported.')
    fireEvent.click(screen.getByTestId('workspace-import-btn'))
    await waitFor(() => expect(api.importWorkspace).toHaveBeenCalledWith(expect.anything(), ['connections'], 'merge', 'connections'))
  })

  it('has nothing to apply for a file that is the same as the workspace', async () => {
    api.validateWorkspace.mockResolvedValue(previewOf(report({ unchanged: ['local'] })))
    render(<WorkspacePage />)
    uploadFile()
    expect(await screen.findByText(/There is nothing to import/)).toBeInTheDocument()
    expect(screen.getByTestId('workspace-import-btn')).toBeDisabled()
  })

  it('does not call a file that is left out a part of the workspace', async () => {
    api.validateWorkspace.mockResolvedValue(previewOf(report({ skipped: [{ item: 'orders.>', text: 'its proto source is neither here nor in the file' }] })))
    render(<WorkspacePage />)
    uploadFile()
    expect(await screen.findByText(/holds only what is left out above/)).toBeInTheDocument()
    expect(screen.queryByText(/has all of it already/)).not.toBeInTheDocument()
  })

  it('leaves the result on the page and says what is not finished', async () => {
    api.importWorkspace.mockResolvedValue([
      report({ key: 'proto_sources', added: ['shop'], unfinished: [{ item: 'shop', text: 'the version main was not fetched' }] }),
    ])
    render(<WorkspacePage />)
    uploadFile()
    await screen.findByTestId('import-report-connections')
    fireEvent.click(screen.getByTestId('workspace-import-btn'))

    const outcome = await screen.findByTestId('import-outcome')
    expect(outcome).toHaveTextContent('ws.json was imported, but some of it needs your attention')
    expect(outcome).toHaveTextContent('Added (1): shop')
    expect(outcome).toHaveTextContent('Not finished: shop: the version main was not fetched')
    expect(toast.success).not.toHaveBeenCalled()
    expect(screen.queryByTestId('workspace-import-btn')).toBeNull()
    expect(forgetMovedConnections).toHaveBeenCalled()
  })

  it.each([
    { error: new Error('no space left'), title: 'Nothing was imported', reason: 'no space left' },
    {
      error: new ConnectError('', Code.DeadlineExceeded),
      title: 'The answer was lost, so the import may have gone through',
      reason: 'did not answer in time',
    },
  ])('asks for the word again after a failure: $title', async ({ error, title, reason }) => {
    api.importWorkspace.mockRejectedValue(error)
    render(<WorkspacePage />)
    uploadFile()
    fireEvent.click(await screen.findByTestId('strategy-replace'))
    await screen.findByTestId('import-report-connections-deleted')
    fireEvent.click(screen.getByTestId('workspace-import-btn'))
    fireEvent.change(await screen.findByTestId('replace-confirm-input'), { target: { value: 'REPLACE' } })
    const previews = api.validateWorkspace.mock.calls.length
    fireEvent.click(screen.getByTestId('replace-confirm-btn'))

    const outcome = await screen.findByTestId('import-outcome')
    expect(outcome).toHaveTextContent(title)
    expect(outcome).toHaveTextContent(reason)
    expect(screen.queryByTestId('replace-confirm')).toBeNull()
    await waitFor(() => expect(api.validateWorkspace.mock.calls.length).toBeGreaterThan(previews))
    await waitFor(() => expect(screen.getByTestId('workspace-import-btn')).toBeEnabled())
    fireEvent.click(screen.getByTestId('workspace-import-btn'))
    expect(await screen.findByTestId('replace-confirm-input')).toHaveValue('')
  })
})
