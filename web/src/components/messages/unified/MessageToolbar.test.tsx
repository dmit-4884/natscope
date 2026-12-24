import type { ComponentProps } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { fireEvent, render, screen } from '@/test/utils'
import { EMPTY_FILTERS } from '../searchQuery'
import { MessageToolbar } from './MessageToolbar'

function renderToolbar(change: Partial<ComponentProps<typeof MessageToolbar>>) {
  render(
    <MemoryRouter>
    <MessageToolbar
      mode="realtime"
      onModeChange={vi.fn()}
      filters={EMPTY_FILTERS}
      onFiltersChange={vi.fn()}
      onRemoveFilter={vi.fn()}
      onClearAllFilters={vi.fn()}
      showFiltersPanel={false}
      onToggleFiltersPanel={vi.fn()}
      availableSubjects={[]}
      messageCount={0}
      limit={50}
      onLimitChange={vi.fn()}
      onRefetch={vi.fn()}
      isFetching={false}
      liveLimit={100}
      onLiveLimitChange={vi.fn()}
      isLive
      isPaused={false}
      waiting={0}
      displayRate={0}
      preferredRate={0}
      onTogglePause={vi.fn()}
      onClearLive={vi.fn()}
      onDisplayRateChange={vi.fn()}
      compareMode={false}
      onToggleCompareMode={vi.fn()}
      onOpenExport={vi.fn()}
      bookmarkCount={0}
      bookmarksHref="/bookmarks"
      listDirection="backward"
      {...change}
    />
    </MemoryRouter>,
  )
}

describe('MessageToolbar in realtime', () => {
  it('keeps the Pause button in place while the feed connects', () => {
    renderToolbar({ isLive: false })
    expect(screen.getByRole('button', { name: /Pause/ })).toBeDisabled()
  })

  it('says how many messages wait for Resume, and lets it be pressed without a connection', () => {
    renderToolbar({ isLive: false, isPaused: true, waiting: 20_000 })
    expect(screen.getByRole('button', { name: 'Resume (+20,000)' })).toBeEnabled()
  })

  it('keeps the rate from Preferences on offer after another choice', () => {
    renderToolbar({ displayRate: 5, preferredRate: 7 })
    const select = screen.getByRole('combobox', { name: 'Display rate' })
    expect(select).toHaveTextContent('5 msg/s')
    fireEvent.click(select)
    expect(screen.getByRole('option', { name: '7 msg/s' })).toBeInTheDocument()
  })
})
