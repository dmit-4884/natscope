import { describe, expect, it, vi, beforeEach } from 'vitest'
import { Code, ConnectError } from '@connectrpc/connect'
import { renderHook } from '@testing-library/react'
import { QueryClientProvider } from '@tanstack/react-query'
import { NoAnswerError } from '@/api/grpc/noAnswer'
import * as api from '@/api/templates'
import { createTestQueryClient } from '@/test/utils'
import { useCreateTemplate } from './useTemplateMutations'

vi.mock('@/api/templates', () => ({ createTemplate: vi.fn(), listTemplates: vi.fn() }))

const { createTemplate, listTemplates } = vi.mocked(api)

const input: api.TemplateInput = { name: 'order', subject: 'orders.new', messageType: '', data: '{}' }
const saved = (id: string): api.MessageTemplate => ({ ...input, id, createdAt: 0, updatedAt: 0 })
const lost = () => new ConnectError('lost', Code.Unavailable, undefined, undefined, new NoAnswerError('unreachable'))

function renderCreate() {
  const client = createTestQueryClient()
  client.setQueryData(['templates'], [saved('twin')])
  const { result } = renderHook(() => useCreateTemplate(), {
    wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  })
  const { mutateAsync } = result.current
  return () => mutateAsync(input)
}

describe('useCreateTemplate', () => {
  beforeEach(() => {
    vi.resetAllMocks()
  })

  it('finds a template whose save lost its answer', async () => {
    createTemplate.mockRejectedValue(lost())
    listTemplates.mockResolvedValue([saved('twin'), saved('new')])

    await expect(renderCreate()()).resolves.toMatchObject({ id: 'new' })
  })

  it('does not save it again on the next try', async () => {
    createTemplate.mockRejectedValue(lost())
    listTemplates.mockRejectedValueOnce(lost())
    const create = renderCreate()
    await expect(create()).rejects.toThrow('lost')

    listTemplates.mockResolvedValue([saved('twin'), saved('new')])
    await expect(create()).resolves.toMatchObject({ id: 'new' })
    expect(createTemplate).toHaveBeenCalledTimes(1)
  })

  it('saves it on the next try when it is not there, and takes no older twin for it', async () => {
    createTemplate.mockRejectedValueOnce(lost()).mockResolvedValue(saved('new'))
    listTemplates.mockResolvedValue([saved('twin')])
    const create = renderCreate()

    await expect(create()).rejects.toThrow('lost')
    await expect(create()).resolves.toMatchObject({ id: 'new' })
    expect(createTemplate).toHaveBeenCalledTimes(2)
  })
})
