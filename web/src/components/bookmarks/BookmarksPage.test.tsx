import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, Outlet, Route, Routes } from 'react-router-dom'
import { Code, ConnectError } from '@connectrpc/connect'
import { createBookmark, deleteBookmark, listBookmarks, setBookmarkNote, type Bookmark } from '@/api/bookmarks'
import { getStreams } from '@/api/streams'
import { fireEvent, render, screen, waitFor, within } from '@/test/utils'
import BookmarksPage from './BookmarksPage'

vi.mock('@/api/bookmarks', () => ({ listBookmarks: vi.fn(), createBookmark: vi.fn(), setBookmarkNote: vi.fn(), deleteBookmark: vi.fn() }))
vi.mock('@/api/streams', async (importOriginal) => ({ ...(await importOriginal<object>()), getStreams: vi.fn() }))

const bookmark = (id: string, change: Partial<Bookmark> = {}): Bookmark => ({
  id, streamName: 'ORDERS', streamCreatedAt: 100, sequence: 5, subject: 'orders.new', messageTime: 1000, note: '', createdAt: 0, ...change,
})

function show(address = '/c/c1/bookmarks') {
  render(
    <MemoryRouter initialEntries={[address]}>
      <Routes>
        <Route path="/c/:connectionId" element={<Outlet context={{ connectionId: 'c1' }} />}>
          <Route path="bookmarks" element={<BookmarksPage />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  )
}

const rows = () => screen.findAllByTestId('bookmark')

describe('BookmarksPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(getStreams).mockResolvedValue({
      streams: [
        { name: 'ORDERS', created: 100, state: { first_seq: 3 } },
        { name: 'ANEW', created: 200 },
      ],
    } as Awaited<ReturnType<typeof getStreams>>)
  })

  it('opens a message by its number and its time, and tells which ones are lost and why', async () => {
    vi.mocked(listBookmarks).mockResolvedValue([
      bookmark('1'),
      bookmark('2', { sequence: 2 }),
      bookmark('3', { streamName: 'ANEW' }),
      bookmark('4', { streamName: 'DELETED' }),
    ])
    show()
    const [open, expired, anew, deleted] = await rows()
    expect(within(open).getByRole('link')).toHaveAttribute('href', '/c/c1/streams/ORDERS/messages?msg=5-1000')
    await waitFor(() => expect(expired).toHaveTextContent('The message left the stream'))
    expect(anew).toHaveTextContent('The stream was made anew')
    expect(deleted).toHaveTextContent('The stream was deleted')
    for (const lost of [expired, anew, deleted]) expect(within(lost).queryByRole('link')).toBeNull()
  })

  it('finds by the note, and keeps to the stream of the address', async () => {
    vi.mocked(listBookmarks).mockResolvedValue([bookmark('1', { note: 'Broken total' }), bookmark('2', { sequence: 7 }), bookmark('3', { streamName: 'ANEW', note: 'broken too' })])
    show('/c/c1/bookmarks?stream=ORDERS')
    expect(await rows()).toHaveLength(2)
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'broken' } })
    await waitFor(async () => expect(await rows()).toHaveLength(1))
    expect((await rows())[0]).toHaveTextContent('Broken total')
  })

  it('saves a note, and keeps the text when that fails', async () => {
    vi.mocked(listBookmarks).mockResolvedValue([bookmark('1')])
    vi.mocked(setBookmarkNote).mockRejectedValueOnce(new ConnectError('disk', Code.ResourceExhausted)).mockResolvedValue(bookmark('1', { note: 'look here' }))
    show()
    fireEvent.click(await screen.findByRole('button', { name: 'Add a note to #5' }))
    const field = screen.getByRole('textbox', { name: 'Note' })
    fireEvent.change(field, { target: { value: 'look here' } })
    fireEvent.keyDown(field, { key: 'Enter' })
    await waitFor(() => expect(setBookmarkNote).toHaveBeenCalledWith('1', 'look here'))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled())
    expect(field).toHaveValue('look here')
    vi.mocked(listBookmarks).mockResolvedValue([bookmark('1', { note: 'look here' })])
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByRole('button', { name: 'Edit the note of #5: look here' })).toBeInTheDocument()
  })

  it('deletes at once without a note, and asks before a note goes', async () => {
    vi.mocked(listBookmarks).mockResolvedValue([bookmark('1'), bookmark('2', { sequence: 7, note: 'typed by hand' })])
    // Another tab was first.
    vi.mocked(deleteBookmark).mockRejectedValue(new ConnectError('gone', Code.NotFound))
    show()
    fireEvent.click(await screen.findByRole('button', { name: 'Delete the bookmark of ORDERS #5' }))
    vi.mocked(listBookmarks).mockResolvedValue([bookmark('2', { sequence: 7, note: 'typed by hand' })])
    await waitFor(async () => expect(await rows()).toHaveLength(1))

    fireEvent.click(screen.getByRole('button', { name: 'Delete the bookmark of ORDERS #7' }))
    expect(deleteBookmark).toHaveBeenCalledTimes(1)
    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveTextContent('typed by hand')
    vi.mocked(listBookmarks).mockResolvedValue([])
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))
    expect(await screen.findByText('No bookmarks yet')).toBeInTheDocument()
    expect(createBookmark).not.toHaveBeenCalled()
  })
})
