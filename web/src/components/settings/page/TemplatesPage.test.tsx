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
  headers: { 'X-Env': 'prod' },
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
})
