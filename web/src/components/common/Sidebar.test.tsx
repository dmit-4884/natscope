import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { act, fireEvent, render, screen } from '@/test/utils'
import { resetSidebarUi, useSidebarUiStore } from '@/stores/sidebarUiStore'
import Sidebar from './Sidebar'

vi.mock('@/contexts/connection', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/contexts/connection')>()),
  useConnectionPolicy: () => ({ readOnly: false, label: null }),
}))
vi.mock('../streams/StreamList', () => ({ default: () => null }))
vi.mock('../kv/KVList', () => ({ default: () => null }))
vi.mock('../objects/ObjectList', () => ({ default: () => null }))

function renderSidebar(props: { drawerOnly?: boolean } = {}) {
  return render(
    <MemoryRouter initialEntries={['/c/conn-1/services']}>
      <Sidebar connectionId="conn-1" {...props} />
    </MemoryRouter>,
  )
}

const openDrawer = () => act(() => useSidebarUiStore.getState().setDrawerOpen(true))

describe('Sidebar on a small screen', () => {
  beforeEach(() => {
    window.matchMedia = vi.fn().mockReturnValue({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })
  })
  afterEach(() => {
    Reflect.deleteProperty(window, 'matchMedia')
    resetSidebarUi()
  })

  it('opens as a dialog and closes after a page is chosen', () => {
    renderSidebar()
    expect(screen.queryByRole('dialog', { name: 'Navigation' })).not.toBeInTheDocument()

    openDrawer()
    expect(screen.getByRole('dialog', { name: 'Navigation' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('link', { name: 'Consumers' }))
    expect(screen.queryByRole('dialog', { name: 'Navigation' })).not.toBeInTheDocument()
  })

  it('closes on Escape and on a tap beside it', () => {
    renderSidebar()
    openDrawer()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: 'Navigation' })).not.toBeInTheDocument()

    openDrawer()
    fireEvent.click(screen.getByTestId('sidebar-backdrop'))
    expect(screen.queryByRole('dialog', { name: 'Navigation' })).not.toBeInTheDocument()
  })
})

describe('Sidebar on a wide screen', () => {
  it('stays docked, and leaves the settings to their own navigation', () => {
    const { unmount } = renderSidebar()
    expect(screen.getByRole('navigation', { name: 'Streams navigation' })).toBeInTheDocument()
    unmount()

    renderSidebar({ drawerOnly: true })
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument()
  })
})
