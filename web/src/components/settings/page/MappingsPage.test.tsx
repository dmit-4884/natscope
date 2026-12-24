import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { NO_FRAMING } from '@/api/framing'
import * as api from '@/api/mappings'
import * as protoApi from '@/api/proto'
import * as sourcesApi from '@/api/protoSources'
import { UnsavedChangesProvider } from '@/components/common/UnsavedChangesProvider'
import { fireEvent, render, screen, waitFor, within } from '@/test/utils'
import { toast } from '@/utils/toast'
import MappingsPage from './MappingsPage'

vi.mock('@/api/mappings', async (importOriginal) => ({
  ...(await importOriginal<typeof api>()),
  listMappings: vi.fn(), createMapping: vi.fn(), updateMapping: vi.fn(), importMappings: vi.fn(), getMappingHealth: vi.fn(),
}))
vi.mock('@/api/proto', async (importOriginal) => ({ ...(await importOriginal<typeof protoApi>()), listSchemaTypes: vi.fn() }))
vi.mock('@/api/protoSources', async (importOriginal) => ({
  ...(await importOriginal<typeof sourcesApi>()), getProtoSources: vi.fn(), listSourceRevisions: vi.fn(),
}))
vi.mock('@/contexts/streams', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/contexts/streams')>()), useStreamEntities: () => ({ streams: [] }),
}))

const mapping = (over: Partial<api.MappingItem> = {}): api.MappingItem => ({
  id: 'm1', pattern: 'orders.>', messageType: 'shop.Order', sourceId: 'acme', framing: NO_FRAMING, createdAt: 1, updatedAt: 1, ...over,
})
const source = (id: string, name: string, enabled = true) => ({ id, name, enabled, sourceType: 'local', repository: '', watcherEnabled: false, created_at: 0 })
const type = (sourceId: string, fullName: string) =>
  ({ id: `${sourceId}|${fullName}`, fullName, kind: 'message', packageName: 'shop', sourceId, dependency: false }) as protoApi.SchemaType

function open(path = '/settings/mappings') {
  const page = (
    <UnsavedChangesProvider>
      <MappingsPage />
    </UnsavedChangesProvider>
  )
  render(<RouterProvider router={createMemoryRouter([{ path: '/settings/mappings', element: page }], { initialEntries: [path] })} />)
}
const form = () => within(screen.getByTestId('mapping-form'))
const field = (label: string) => form().getByLabelText(new RegExp(`^${label}`))
const pick = async (control: HTMLElement, option: string | RegExp) => {
  fireEvent.click(control)
  fireEvent.click(await screen.findByRole('option', { name: option }))
}
const save = (name: string) => form().getByRole('button', { name })

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(api.listMappings).mockResolvedValue({ items: [mapping()], total: 1 })
  vi.mocked(api.getMappingHealth).mockResolvedValue([])
  vi.mocked(sourcesApi.getProtoSources).mockResolvedValue({ items: [source('acme', 'acme'), source('contracts', 'Контракты')] as sourcesApi.ProtoSource[] })
  vi.mocked(sourcesApi.listSourceRevisions).mockResolvedValue([])
  vi.mocked(protoApi.listSchemaTypes).mockResolvedValue([type('acme', 'shop.Order'), type('acme', 'shop.Refund'), type('contracts', 'legal.Contract')])
})

describe('the form of a mapping', () => {
  it.each(['$KV.config.>', 'заказы.>', 'app/slash.*', 'a:b'])('takes the pattern %s', async (pattern) => {
    vi.mocked(api.createMapping).mockResolvedValue(mapping())
    open(`/settings/mappings?subject=x&type=shop.Order&source=acme`)
    await screen.findByTestId('mapping-form')
    fireEvent.change(field('Subject pattern'), { target: { value: pattern } })
    await waitFor(() => expect(save('Add mapping')).toBeEnabled())
    fireEvent.click(save('Add mapping'))
    await waitFor(() => expect(api.createMapping).toHaveBeenCalledWith(pattern, 'shop.Order', 'acme', NO_FRAMING, undefined))
  })

  it.each(['.a', 'a..b', 'a.', 'a b', 'a.>.b', 'a*'])('explains what is wrong with %s', async (pattern) => {
    open(`/settings/mappings?subject=x&type=shop.Order&source=acme`)
    await screen.findByTestId('mapping-form')
    fireEvent.change(field('Subject pattern'), { target: { value: pattern } })
    expect(field('Subject pattern')).toHaveAccessibleDescription(/subject/)
    expect(save('Add mapping')).toBeDisabled()
  })

  it('drops the type when the new source does not have it', async () => {
    open()
    fireEvent.click(await screen.findByRole('button', { name: 'Edit mapping orders.>' }))
    expect(save('Save changes')).toBeEnabled()
    await pick(field('Source'), 'Контракты')
    expect(field('Message type')).toHaveTextContent('Select type…')
    expect(save('Save changes')).toBeDisabled()
    await pick(field('Message type'), /Contract/)
    expect(save('Save changes')).toBeEnabled()
  })

  it('shows a source that is off with the type, and still takes another pattern', async () => {
    vi.mocked(sourcesApi.getProtoSources).mockResolvedValue({ items: [source('acme', 'acme', false)] as sourcesApi.ProtoSource[] })
    vi.mocked(protoApi.listSchemaTypes).mockResolvedValue([])
    vi.mocked(api.updateMapping).mockResolvedValue(mapping())
    open()
    fireEvent.click(await screen.findByRole('button', { name: 'Edit mapping orders.>' }))
    expect(field('Source')).toHaveTextContent('acme (off)')
    expect(await screen.findByText(/This source is off/)).toBeInTheDocument()
    expect(field('Message type')).toHaveTextContent('shop.Order')
    fireEvent.change(field('Subject pattern'), { target: { value: 'orders.new' } })
    fireEvent.click(save('Save changes'))
    await waitFor(() => expect(api.updateMapping).toHaveBeenCalledWith('m1', { pattern: 'orders.new' }))
  })

  it('does not write over a change somebody made meanwhile', async () => {
    vi.mocked(api.updateMapping).mockResolvedValue(mapping())
    const warning = vi.spyOn(toast, 'warning')
    open()
    fireEvent.click(await screen.findByRole('button', { name: 'Edit mapping orders.>' }))
    await waitFor(() => expect(field('Message type')).toHaveRole('button'))
    await pick(field('Message type'), /Refund/)
    vi.mocked(api.listMappings).mockResolvedValue({ items: [mapping({ messageType: 'shop.Else' })], total: 1 })
    fireEvent.click(save('Save changes'))
    await waitFor(() => expect(warning).toHaveBeenCalledWith(expect.stringContaining('changed the message type'), expect.anything()))
    expect(api.updateMapping).not.toHaveBeenCalled()
  })

  it('asks before it drops what was typed', async () => {
    open()
    fireEvent.click(await screen.findByRole('button', { name: 'Edit mapping orders.>' }))
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByTestId('mapping-form')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Edit mapping orders.>' }))
    fireEvent.change(field('Subject pattern'), { target: { value: 'typed.>' } })
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(await screen.findByRole('dialog')).toHaveTextContent('Discard unsaved changes')
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
    await waitFor(() => expect(screen.queryByTestId('mapping-form')).not.toBeInTheDocument())
  })

  it('says which mapping wins', async () => {
    vi.mocked(api.listMappings).mockResolvedValue({ items: [mapping(), mapping({ id: 'm2', pattern: 'orders.*.eu' })], total: 2 })
    open('/settings/mappings?subject=orders.new.*')
    expect(await screen.findByTestId('mapping-rivals')).toHaveTextContent('orders.*.eu is as specific as this pattern')
    fireEvent.change(field('Subject pattern'), { target: { value: 'orders.>' } })
    expect(screen.getByTestId('mapping-rivals')).toHaveTextContent('this one would never be used')
  })
})

describe('the list of mappings', () => {
  it('is searched by the name of the source and without outer spaces', async () => {
    vi.mocked(api.listMappings).mockResolvedValue({ items: [mapping(), mapping({ id: 'm2', pattern: 'legal.>', sourceId: 'contracts' })], total: 2 })
    open()
    await screen.findByText('orders.>')
    fireEvent.change(screen.getByRole('textbox', { name: /Search by pattern/ }), { target: { value: '  контр ' } })
    await waitFor(() => expect(screen.queryByText('orders.>')).not.toBeInTheDocument())
    expect(screen.getByText('legal.>')).toBeInTheDocument()
  })

  it('says that the health could not be checked, and checks again', async () => {
    vi.mocked(api.getMappingHealth).mockRejectedValueOnce(new Error('the server is busy'))
    open()
    expect(await screen.findByText('the server is busy')).toBeInTheDocument()
    expect(screen.getByText('Not checked')).toBeInTheDocument()
    vi.mocked(api.getMappingHealth).mockResolvedValue([{ id: 'm1', health: 'ok', detail: '' }])
    fireEvent.click(screen.getByRole('button', { name: 'Check again' }))
    expect(await screen.findByText('Ready')).toBeInTheDocument()
  })

  it('marks a mapping that is never used', async () => {
    vi.mocked(api.listMappings).mockResolvedValue({ items: [mapping(), mapping({ id: 'm2', sourceId: 'contracts', createdAt: 2 })], total: 2 })
    open()
    expect(await screen.findAllByTestId('mapping-unused')).toHaveLength(1)
  })
})

describe('the import of mappings', () => {
  it('takes a dropped file, shows what it changes and says what it did', async () => {
    vi.mocked(api.importMappings).mockResolvedValue({ created: 1, updated: 1 })
    const success = vi.spyOn(toast, 'success')
    open()
    await screen.findByText('orders.>')
    fireEvent.click(screen.getByRole('button', { name: 'Import' }))
    const file = new File(
      [JSON.stringify({ version: 3, mappings: [{ pattern: 'orders.>', messageType: 'shop.Refund' }, { pattern: 'new.>', messageType: 'shop.Order', framing: { kind: 'grpc' } }] })],
      'imp.json',
    )
    fireEvent.drop(screen.getByText('Drop a JSON file or click to browse'), { dataTransfer: { files: [file] } })

    await pick(await screen.findByLabelText('Source for several mappings'), 'acme')
    fireEvent.click(screen.getByRole('button', { name: 'Apply to all' }))
    expect(screen.getByTestId('import-summary')).toHaveTextContent('1 to add · 1 to update')
    expect(screen.getByTestId('review-row-0')).toHaveTextContent('Updates')
    expect(screen.getByTestId('review-row-1')).toHaveTextContent('gRPC frame')
    fireEvent.click(screen.getByRole('button', { name: 'Import 2' }))
    await waitFor(() => expect(success).toHaveBeenCalledWith('Import finished: 1 mapping added, 1 updated'))
  })
})
