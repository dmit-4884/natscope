import { describe, expect, it, vi } from 'vitest'
import { readAllPages } from './allPages'

describe('readAllPages', () => {
  it('follows the token to the last page', async () => {
    const readPage = vi.fn(async ({ pageToken }: { pageToken: string }) =>
      pageToken === '' ? { items: [1, 2], nextPageToken: 'b' } : { items: [3], nextPageToken: '' },
    )
    expect(await readAllPages(readPage)).toEqual([1, 2, 3])
    expect(readPage.mock.calls.map(([request]) => request)).toEqual([
      { pageSize: 500, pageToken: '' },
      { pageSize: 500, pageToken: 'b' },
    ])
  })

  it('comes to an end when the server never names a last page', async () => {
    const readPage = vi.fn(async () => ({ items: [1], nextPageToken: 'again' }))
    expect(await readAllPages(readPage)).toHaveLength(100)
  })
})
