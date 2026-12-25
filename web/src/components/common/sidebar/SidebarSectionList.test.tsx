import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ComponentProps } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { render, screen } from '@/test/utils'
import { SidebarSectionList } from './SidebarSectionList'

const policy = vi.hoisted(() => ({ readOnly: false }))

vi.mock('@/contexts/connection', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/contexts/connection')>()),
  useConnectionPolicy: () => ({ readOnly: policy.readOnly, label: null }),
  useSidebarLayoutPending: () => false,
}))

const answered = { isLoading: false, isFetching: false, error: null, refetch: vi.fn() }

function renderList(change: Partial<ComponentProps<typeof SidebarSectionList>>) {
  render(
    <MemoryRouter>
      <SidebarSectionList
        connectionId="conn-1"
        section="kv"
        query={answered}
        names={['orders']}
        selectedName={undefined}
        hrefFor={(name) => `/kv/${name}`}
        createHref="/kv/new"
        noun="KV bucket"
        storeNoun="KV store"
        icon={null}
        description="Nothing here"
        createTitle="Create KV Store"
        {...change}
      />
    </MemoryRouter>,
  )
}

describe('SidebarSectionList', () => {
  beforeEach(() => {
    policy.readOnly = false
  })

  it('keeps the names it has when a refresh fails', () => {
    renderList({ query: { ...answered, error: new Error('no answer') } })
    expect(screen.getByRole('link', { name: 'orders' })).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('says why there are no names after the first load failed', () => {
    renderList({ names: undefined, query: { ...answered, error: new Error('no answer') } })
    expect(screen.getByRole('alert')).toHaveTextContent('Failed to load KV stores: no answer')
  })

  it.each([
    ['above the list', ['orders']],
    ['in an empty list', []],
  ])('offers to create one %s', (_, names) => {
    renderList({ names })
    expect(screen.getByRole('link', { name: /create kv store/i })).toHaveAttribute('href', '/kv/new')
  })

  it.each([
    ['above the list', ['orders']],
    ['in an empty list', []],
  ])('does not offer to create one %s on a read-only connection', (_, names) => {
    policy.readOnly = true
    renderList({ names })
    expect(screen.queryByRole('link', { name: /create/i })).not.toBeInTheDocument()
  })
})
