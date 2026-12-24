import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { fireEvent, render, screen, waitFor } from '@/test/utils'
import * as api from '@/api/templates'
import TemplatesPage from './TemplatesPage'

vi.mock('@/api/templates', () => ({
  listTemplates: vi.fn(),
  createTemplate: vi.fn(),
  updateTemplate: vi.fn(),
  deleteTemplate: vi.fn(),
  bulkCreateTemplates: vi.fn(),
  deleteAllTemplates: vi.fn(),
}))
vi.mock('@/components/common/TemplateJsonEditor', () => ({ default: () => null }))
vi.mock('@/contexts/streams/application/queries/useAllStreamSubjects', () => ({ useAllStreamSubjects: () => [] }))
vi.mock('@/contexts/connection', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/contexts/connection')>()),
  useActiveConnection: () => ({ connectionId: null, connection: null, isLoading: false, isConnected: false }),
}))

const template: api.MessageTemplate = {
  id: 't1',
  name: 'create order',
  subject: 'orders.*',
  messageType: '',
  data: '{}',
  headers: { 'X-Env': ['prod'] },
  wildcards: ['eu'],
  createdAt: 0,
  updatedAt: 0,
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(api.listTemplates).mockResolvedValue([template])
  vi.mocked(api.updateTemplate).mockResolvedValue(template)
})

describe('TemplatesPage', () => {
  it('clears the headers and wildcards the user removed from a template', async () => {
    render(
      <MemoryRouter initialEntries={['/settings/templates?edit=t1']}>
        <TemplatesPage />
      </MemoryRouter>,
    )
    fireEvent.click(await screen.findByRole('button', { name: /remove header/i }))
    fireEvent.change(screen.getByPlaceholderText('orders.*'), { target: { value: 'orders.new' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))

    await waitFor(() => expect(api.updateTemplate).toHaveBeenCalled())
    expect(vi.mocked(api.updateTemplate).mock.lastCall).toEqual(['t1', expect.objectContaining({ headers: {}, wildcards: [] })])
  })

  const renderPage = async (...names: string[]) => {
    vi.mocked(api.listTemplates).mockResolvedValue(names.map((name) => ({ ...template, id: name, name })))
    vi.mocked(api.deleteTemplate).mockResolvedValue(undefined)
    render(
      <MemoryRouter initialEntries={['/settings/templates']}>
        <TemplatesPage />
      </MemoryRouter>,
    )
    await screen.findByText(names[0])
  }

  it('deletes only the marked templates a search leaves on screen, and names them first', async () => {
    await renderPage('alpha', 'beta', 'gamma')
    for (const name of ['alpha', 'beta']) fireEvent.click(screen.getByRole('checkbox', { name: `Select ${name}` }))
    fireEvent.change(screen.getByPlaceholderText(/Search by name/), { target: { value: 'gamma' } })
    await waitFor(() => expect(screen.queryByText('alpha')).not.toBeInTheDocument())
    expect(screen.queryByRole('button', { name: /Delete selected/ })).not.toBeInTheDocument()

    fireEvent.change(screen.getByPlaceholderText(/Search by name/), { target: { value: 'alpha' } })
    fireEvent.click(await screen.findByRole('button', { name: 'Delete selected (1)' }))
    expect(screen.getByRole('dialog')).toHaveTextContent('alpha')
    expect(screen.getByRole('dialog')).not.toHaveTextContent('beta')
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(api.deleteTemplate).toHaveBeenCalled())
    expect(vi.mocked(api.deleteTemplate).mock.calls.map(([id]) => id)).toEqual(['alpha'])
  })

  it('copies the marked templates only', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.assign(navigator, { clipboard: { writeText } })
    await renderPage('alpha', 'beta')
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select beta' }))
    fireEvent.click(screen.getByRole('button', { name: 'Copy (1)' }))
    await waitFor(() => expect(writeText).toHaveBeenCalled())
    expect((JSON.parse(writeText.mock.calls[0][0] as string) as { templates: { name: string }[] }).templates.map((t) => t.name)).toEqual(['beta'])
  })

  const openEdit = async () => {
    render(
      <MemoryRouter initialEntries={['/settings/templates?edit=t1']}>
        <TemplatesPage />
      </MemoryRouter>,
    )
    return screen.findByPlaceholderText(/happy path/)
  }

  it('sends only the changed field, so a change of another one stays', async () => {
    const name = await openEdit()
    vi.mocked(api.listTemplates).mockResolvedValue([{ ...template, subject: 'theirs.*' }])
    fireEvent.change(name, { target: { value: 'mine' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(api.updateTemplate).toHaveBeenCalledWith('t1', { name: 'mine' }))
  })

  it('does not overwrite a field somebody else changed without a word', async () => {
    const name = await openEdit()
    vi.mocked(api.listTemplates).mockResolvedValue([{ ...template, name: 'theirs' }])
    fireEvent.change(name, { target: { value: 'mine' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(vi.mocked(api.listTemplates).mock.calls.length).toBeGreaterThan(1))
    expect(api.updateTemplate).not.toHaveBeenCalled()
    expect(screen.getByPlaceholderText(/happy path/)).toHaveValue('mine')
  })

  it('asks before Escape drops what was entered', async () => {
    const name = await openEdit()
    fireEvent.change(name, { target: { value: 'mine' } })
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.getByText('Discard the changes?')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
    await waitFor(() => expect(screen.queryByPlaceholderText(/happy path/)).not.toBeInTheDocument())
  })
})
