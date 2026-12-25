import { create } from '@bufbuild/protobuf'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { settingsClient } from '@/api/grpc/clients'
import { GetSettingsResponseSchema, UpdateSettingsResponseSchema } from '@/gen/services/grpc/settings/v1/settings/settings_service_pb'
import { fireEvent, render, screen, waitFor } from '@/test/utils'
import SettingsTab from './SettingsTab'

vi.mock('@/api/grpc/clients', () => ({ settingsClient: { getSettings: vi.fn(), updateSettings: vi.fn() } }))

describe('SettingsTab', () => {
  // The API and a workspace file can set what the page does not offer.
  const messages = { defaultPageSize: 75, maxPayloadBytesInList: 1024 * 1024 }

  beforeEach(() => {
    vi.mocked(settingsClient.getSettings).mockResolvedValue(create(GetSettingsResponseSchema, { settings: { id: 'u', messages } }))
    vi.mocked(settingsClient.updateSettings).mockResolvedValue(create(UpdateSettingsResponseSchema, { settings: { id: 'u', messages } }))
  })

  it('shows values set elsewhere and saves the others next to them', async () => {
    render(<RouterProvider router={createMemoryRouter([{ path: '/', element: <SettingsTab /> }])} />)
    expect(await screen.findByRole('combobox', { name: /Default page size/ })).toHaveTextContent('75')
    expect(screen.getByRole('textbox', { name: /Preview payload cap/ })).toHaveValue('1024')

    fireEvent.change(screen.getByRole('textbox', { name: 'Max display rate' }), { target: { value: '20' } })
    fireEvent.click(screen.getByRole('button', { name: /^Save/ }))

    await waitFor(() => expect(settingsClient.updateSettings).toHaveBeenCalledWith({ live: { maxDisplayRate: 20 } }))
  })
})
