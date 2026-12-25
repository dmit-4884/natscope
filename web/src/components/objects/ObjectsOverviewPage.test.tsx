import { describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { render, screen } from '@/test/utils'
import type { ObjectBucketInfo } from '@/types/management'
import ObjectsOverviewPage from './ObjectsOverviewPage'

const bucket: ObjectBucketInfo = { bucket: 'files', size: 2048, storage: 'file', num_replicas: 1 }

vi.mock('react-router-dom', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-router-dom')>()),
  useOutletContext: () => ({ connectionId: 'conn-1' }),
}))

vi.mock('@/contexts/connection', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/contexts/connection')>()),
  useConnectionPolicy: () => ({ readOnly: false, label: null, known: true }),
}))

vi.mock('@/contexts/objects', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/contexts/objects')>()),
  useObjectBuckets: () => ({
    data: [{ ...bucket, objects: 0 }, { ...bucket, bucket: 'locked' }, { ...bucket, bucket: 'archive', sealed: true }],
    isLoading: false,
    error: null,
    refetch: vi.fn(),
  }),
}))

describe('ObjectsOverviewPage', () => {
  it('leaves out the count of a bucket whose objects could not be counted', () => {
    render(<MemoryRouter initialEntries={['/c/conn-1/streams']}><ObjectsOverviewPage /></MemoryRouter>)

    expect(screen.getByText('files').closest('a')).toHaveTextContent('0 objects · 2.00 KB')
    expect(screen.getByText('locked').closest('a')).toHaveTextContent('locked')
    expect(screen.getByText('locked').closest('a')).not.toHaveTextContent('object')
  })

  it('marks a sealed bucket', () => {
    render(<MemoryRouter initialEntries={['/c/conn-1/streams']}><ObjectsOverviewPage /></MemoryRouter>)

    expect(screen.getByText('archive').closest('a')).toHaveTextContent('sealed')
    expect(screen.getByText('files').closest('a')).not.toHaveTextContent('sealed')
  })
})
